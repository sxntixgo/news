package extract

import (
	"regexp"
	"strings"
)

// Link aggregators publish a stub instead of a body: hnrss.org's "Article URL: … Comments URL:
// … Points: 203 # Comments: 47", Reddit's "submitted by /u/x [link] [comments]". As the
// article's text it is worse than none: the reader shows two bare links and the summarizer
// summarizes a URL. stubRE finds those lines anywhere in a body, whitespace collapsed or not;
// what a self post wrote around them (Ask HN's text, a Reddit post's own words) stays.
var stubRE = regexp.MustCompile(`(?m)` +
	`(?:^|\s)Article URL:\s*\S+` +
	`|(?:^|\s)Comments URL:\s*\S+` +
	`|(?:^|\s)Points:\s*\d+` +
	`|(?:^|\s)# Comments:\s*\d+` +
	`|(?:^|\s)submitted by\s+/u/\S+\s*\[link\]\s*\[comments\]`)

// WithoutStub is text with any aggregator stub taken out, "" when that was all there was.
func WithoutStub(text string) string {
	if !strings.Contains(text, "URL:") && !strings.Contains(text, "submitted by") {
		return text // the common case, untouched to the byte
	}
	var lines []string
	for _, ln := range strings.Split(stubRE.ReplaceAllString(text, ""), "\n") {
		if s := strings.TrimSpace(ln); s != "" {
			lines = append(lines, s)
		}
	}
	return strings.Join(lines, "\n")
}
