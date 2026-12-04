package feeds

// app/dedupe.py canonical_url: strip tracking noise so the same article
// shared twice collapses to one key.

import (
	"net/url"
	"regexp"
	"strings"
)

// junkParams matches tracking parameters that never identify the article —
// app/dedupe.py _JUNK_PARAMS, matched against each decoded query key.
var junkParams = regexp.MustCompile(`(?i)^(utm_|fbclid$|gclid$|mc_[ce]id$|ref$|ref_src$|source$|cmpid$|smid$|partner$|__twitter_impression$|s$|at_medium$|at_campaign$)`)

// canonicalURL forces the scheme to https, lowercases the host and drops its
// www. and default ports, removes junk query params (order kept), and discards
// the fragment; trailing path slashes go, but a bare "/" stays.
func canonicalURL(raw string) string {
	if raw == "" {
		return ""
	}
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return strings.ToLower(strings.TrimSpace(raw))
	}

	host := strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.")
	if p := u.Port(); p != "" && p != "0" && p != "80" && p != "443" {
		host += ":" + p
	}

	var kept []string
	for _, pair := range strings.Split(u.RawQuery, "&") {
		if pair == "" {
			continue
		}
		k, v, _ := strings.Cut(pair, "=")
		if !junkParams.MatchString(unescape(k)) {
			kept = append(kept, unescape(k)+"="+unescape(v))
		}
	}

	// The path is taken raw, as urlsplit does: u.Path would decode %20 and %C3%A9,
	// changing the key for every URL Python already clustered.
	path := strings.TrimRight(rawPath(strings.TrimSpace(raw), u.Scheme), "/")
	if path == "" {
		path = "/"
	}
	if !strings.HasPrefix(path, "/") { // urlunsplit puts "/" before a path once there is a netloc slot
		path = "/" + path
	}
	out := "https://" + host + path
	if len(kept) > 0 {
		out += "?" + strings.Join(kept, "&")
	}
	return out
}

// unescape decodes one percent/plus-encoded query token; on malformed input it
// keeps the raw text rather than dropping the pair.
func unescape(s string) string {
	if v, err := url.QueryUnescape(s); err == nil {
		return v
	}
	return s
}

// rawPath is the path exactly as written: what urlsplit returns for it, with the scheme,
// the authority, the query and the fragment cut away and nothing decoded.
func rawPath(s, scheme string) string {
	if i := strings.IndexByte(s, '#'); i >= 0 {
		s = s[:i]
	}
	if i := strings.IndexByte(s, '?'); i >= 0 {
		s = s[:i]
	}
	if scheme != "" && len(s) > len(scheme) && strings.EqualFold(s[:len(scheme)+1], scheme+":") {
		s = s[len(scheme)+1:]
	}
	if strings.HasPrefix(s, "//") {
		s = s[2:]
		if i := strings.IndexByte(s, '/'); i >= 0 {
			return s[i:]
		}
		return ""
	}
	return s
}
