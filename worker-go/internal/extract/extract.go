// Package extract is extract.py: article body extraction as an ordered chain of rungs,
// the winner recorded on articles.extract_source. go-trafilatura and go-readability stand in
// for the Python extractors; they are not byte-identical, so the contract suite asserts
// containment (the body survived, the chrome did not) and scripts compare real pages.
package extract

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-shiori/go-readability"
	"github.com/markusmobius/go-trafilatura"
	"github.com/sxntixgo/news/worker-go/internal/netguard"
)

const (
	MinUsefulChars = 200
	BotUA          = "rss-reader/1.0"
	BrowserUA      = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
		"(KHTML, like Gecko) Chrome/124.0 Safari/537.36"

	SourceHTTP        = "http"
	SourceBrowserUA   = "http_browser_ua"
	SourceReadability = "readability"
	SourceArchive     = "archive"
	SourceFeedContent = "feed_content"
	SourceSnippet     = "snippet"
	SourceYouTube     = "youtube_transcript"
	SourceNone        = "none"
)

var (
	ogImageRE   = regexp.MustCompile(`(?i)<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']`)
	twitterRE   = regexp.MustCompile(`(?i)https?://(?:www\.|mobile\.)?(?:twitter|x)\.com/[A-Za-z0-9_]+/status/\d+`)
	instagramRE = regexp.MustCompile(`(?i)https?://(?:www\.)?instagram\.com/(?:p|reel|tv)/[A-Za-z0-9_-]+/?`)
	embedRE     = regexp.MustCompile(`(?is)<blockquote\b[^>]*class=["'][^"']*(twitter-tweet|instagram-media)[^"']*["'][^>]*>(.*?)</blockquote>`)
	tagsRE      = regexp.MustCompile(`<[^>]+>`)
	blanksRE    = regexp.MustCompile(`[ \t]+`)
	originRE    = regexp.MustCompile(`^(https?://[^/]+).*$`)
	// A Bluesky post's page is an app that needs JavaScript: without it, all there is to read is
	// the notice saying so. The post is read from the API (bluesky.go), else from the feed.
	appOnlyRE = regexp.MustCompile(`^https://bsky\.app/profile/([^/]+)/post/([^/?#]+)`)
)

// Fetcher does the HTTP; a field so tests can count requests without a server.
type Fetcher struct {
	Client *http.Client
	Log    *slog.Logger
	// Archive is the Wayback Machine's base URL, asked for its latest copy of a page the
	// site itself would not give (a bot wall answers 403 or a challenge page). "" skips it.
	Archive string
	// Bluesky is the AT Protocol API a Bluesky post is read through (the public AppView).
	// "" reads posts from the feed alone.
	Bluesky string
}

// archiveLatest is a Wayback timestamp past any capture: it redirects to the newest one,
// and id_ asks for the page as the site served it, without the archive's toolbar.
const archiveLatest = "29991231000000id_"

// NewFetcher is httpx.get(timeout=10, follow_redirects=True).
func NewFetcher(log *slog.Logger) *Fetcher {
	return &Fetcher{Client: netguard.Client(10 * time.Second), Log: log} // public addresses only
}

// fetch is _fetch: the body on a 2xx, else "" (Python's None).
func (f *Fetcher) fetch(ctx context.Context, u, ua, referer string) string {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return ""
	}
	req.Header.Set("User-Agent", ua)
	req.Header.Set("Accept", "text/html,application/xhtml+xml")
	if referer != "" {
		req.Header.Set("Referer", referer)
	}
	resp, err := f.Client.Do(req)
	if err != nil {
		f.Log.Debug("fetch failed", "url", u, "err", err)
		return ""
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return ""
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, 20<<20))
	if err != nil {
		return ""
	}
	return string(b)
}

func clean(s string) string { return blanksRE.ReplaceAllString(strings.TrimSpace(s), " ") }

func chars(s string) int { return utf8.RuneCountInString(s) }

// trafilaturaText is trafilatura.extract(html): main text, plus comments as Python includes them.
func trafilaturaText(html, pageURL string) string {
	opts := trafilatura.Options{EnableFallback: true}
	if u, err := url.Parse(pageURL); err == nil {
		opts.OriginalURL = u
	}
	res, err := trafilatura.Extract(strings.NewReader(html), opts)
	if err != nil || res == nil || res.ContentNode == nil {
		return ""
	}
	text := nodeText(res.ContentNode)
	if res.CommentsNode != nil {
		if c := nodeText(res.CommentsNode); c != "" {
			text += "\n" + c
		}
	}
	return text
}

// readabilityText is _readability: the summary HTML with tags turned into spaces.
func readabilityText(html, pageURL string) string {
	u, _ := url.Parse(pageURL)
	art, err := readability.FromReader(strings.NewReader(html), u)
	if err != nil {
		return ""
	}
	return tagsRE.ReplaceAllString(art.Content, " ")
}

func ogImage(html string) string {
	if m := ogImageRE.FindStringSubmatch(html); m != nil {
		return m[1]
	}
	return ""
}

// embedURLs is _extract_embed_urls: tweet / Instagram permalinks inside embed blockquotes.
func embedURLs(html string) []string {
	var found []string
	seen := map[string]bool{}
	for _, m := range embedRE.FindAllStringSubmatch(html, -1) {
		cls, body, outer := strings.ToLower(m[1]), m[2], m[0]
		var cands []string
		if cls == "instagram-media" {
			cands = append(instagramRE.FindAllString(outer, -1), instagramRE.FindAllString(body, -1)...)
		} else {
			cands = twitterRE.FindAllString(body, -1)
		}
		for _, u := range cands {
			u = strings.TrimRight(u, "/")
			if !seen[u] {
				seen[u] = true
				found = append(found, u)
			}
		}
	}
	return found
}

// withEmbeds is _with_embeds + _merge_embed_urls.
func withEmbeds(text, html string) string {
	var add []string
	for _, u := range embedURLs(html) {
		if !strings.Contains(text, u) {
			add = append(add, u)
		}
	}
	if len(add) == 0 {
		return text
	}
	if text == "" {
		return strings.Join(add, "\n")
	}
	return text + "\n\n" + strings.Join(add, "\n")
}

// Extract is extract.extract: (text, og_image, source). Never fails; an unreachable site
// degrades to the feed's own body, then its snippet.
func (f *Fetcher) Extract(ctx context.Context, pageURL, feedContent, rawSnippet string) (string, string, string) {
	og := ""
	if appOnlyRE.MatchString(pageURL) {
		if text, og, source, ok := f.blueskyExtract(ctx, pageURL); ok {
			return text, og, source
		}
		return fromFeed(feedContent, rawSnippet, og)
	}
	html := f.fetch(ctx, pageURL, BotUA, "")
	if html != "" {
		og = ogImage(html)
		if t := clean(trafilaturaText(html, pageURL)); chars(t) >= MinUsefulChars {
			return withEmbeds(t, html), og, SourceHTTP
		}
	}
	// Some sites serve a stub to anything that looks automated.
	origin := originRE.ReplaceAllString(pageURL, "$1/")
	html2 := f.fetch(ctx, pageURL, BrowserUA, origin)
	if html2 != "" {
		if og == "" {
			og = ogImage(html2)
		}
		if t := clean(trafilaturaText(html2, pageURL)); chars(t) >= MinUsefulChars {
			return withEmbeds(t, html2), og, SourceBrowserUA
		}
	}
	for _, cand := range []string{html2, html} {
		if cand != "" {
			if t := clean(readabilityText(cand, pageURL)); chars(t) >= MinUsefulChars {
				return withEmbeds(t, cand), og, SourceReadability
			}
		}
	}
	if f.Archive != "" {
		u := strings.TrimRight(f.Archive, "/") + "/web/" + archiveLatest + "/" + pageURL
		if a := f.fetch(ctx, u, BrowserUA, ""); a != "" {
			if og == "" {
				og = ogImage(a)
			}
			if t, _ := FromHTML(a, pageURL); t != "" {
				return t, og, SourceArchive
			}
		}
	}
	return fromFeed(feedContent, rawSnippet, og)
}

// fromFeed is the last rungs: the feed's own body, then its snippet.
func fromFeed(feedContent, rawSnippet, og string) (string, string, string) {
	if fc := clean(WithoutStub(feedContent)); fc != "" {
		return fc, og, SourceFeedContent
	}
	if sn := clean(WithoutStub(rawSnippet)); sn != "" {
		return sn, og, SourceSnippet
	}
	return "", og, SourceNone
}

// FromHTML runs only the extractor rungs on HTML already fetched: trafilatura, then
// readability, each needing MinUsefulChars. For scripts/compare_extract.py, which feeds the
// same page to both implementations so differences are the extractors', not the network's.
func FromHTML(html, pageURL string) (string, string) {
	if t := clean(trafilaturaText(html, pageURL)); chars(t) >= MinUsefulChars {
		return withEmbeds(t, html), "trafilatura"
	}
	if t := clean(readabilityText(html, pageURL)); chars(t) >= MinUsefulChars {
		return withEmbeds(t, html), SourceReadability
	}
	return "", SourceNone
}
