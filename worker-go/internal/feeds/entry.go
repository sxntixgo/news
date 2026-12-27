package feeds

// Entry extraction: mapping one gofeed item onto the articles row it becomes.
// Every rule here mirrors feeds.py — _poll_feed's per-entry block,
// _extract_full_content and _extract_thumbnail.

import (
	"regexp"
	"strings"
	"time"

	"github.com/mmcdole/gofeed"

	"github.com/sxntixgo/news/worker-go/internal/extract"
)

// snippetChars is the [:500] feeds.py applies after HTML-stripping the summary.
const snippetChars = 500

// titleChars is how much of a post's text stands in for the title it doesn't have
// (Bluesky and Mastodon feeds have none).
const titleChars = 90

// imgSrc finds the first <img> in an HTML blob — the same regex feeds.py uses
// for its last-resort thumbnail.
var imgSrc = regexp.MustCompile(`(?i)<img[^>]+src=["']([^"']+)["']`)

// article is one feed entry mapped onto the articles row it will become.
type article struct {
	guid      string
	url       string
	title     string
	snippet   string
	body      *string // feed_content: the richest body the feed offers, HTML-stripped
	published *time.Time
	thumbnail *string
}

// extractItem maps one parsed entry to its row. The guid falls back to the
// link (feedparser fills id from link when an item has no <guid>), an empty
// title becomes the text's first words (or "(no title)" without text), and the
// snippet is the HTML-stripped summary cut at 500 characters.
func extractItem(item *gofeed.Item) article {
	a := article{url: item.Link}
	a.guid = item.GUID
	if a.guid == "" {
		a.guid = item.Link
	}

	desc := extract.WithoutStub(stripHTML(item.Description))
	content := extract.WithoutStub(stripHTML(item.Content))
	a.title = decodeEntities(item.Title)
	if a.title == "" {
		a.title = titleFromText(desc)
	}
	if a.title == "" {
		a.title = titleFromText(content)
	}
	if a.title == "" {
		a.title = "(no title)"
	}

	a.snippet = truncateRunes(desc, snippetChars)
	a.body = nil
	if body := content; body != "" { // content:encoded / atom:content wins
		a.body = &body
	} else if desc != "" { // else the summary *is* the body, like _extract_full_content
		a.body = &desc
	}

	if t := item.PublishedParsed; t != nil {
		utc := t.UTC().Truncate(time.Second) // feedparser keeps whole seconds
		a.published = &utc
	} else if t := item.UpdatedParsed; t != nil {
		utc := t.UTC().Truncate(time.Second) // feedparser keeps whole seconds
		a.published = &utc
	}
	a.thumbnail = extractThumbnail(item)
	return a
}

// extractThumbnail walks the same ladder as feeds.py _extract_thumbnail:
// media:thumbnail, then an image media:content, then an image enclosure, then
// the first <img> in the content or description (http only, never .gif).
func extractThumbnail(item *gofeed.Item) *string {
	for _, t := range item.Extensions["media"]["thumbnail"] {
		if u := t.Attrs["url"]; u != "" {
			return &u
		}
	}
	for _, c := range item.Extensions["media"]["content"] {
		if c.Attrs["medium"] == "image" || strings.HasPrefix(c.Attrs["type"], "image/") {
			if u := c.Attrs["url"]; u != "" {
				return &u
			}
		}
	}
	for _, enc := range item.Enclosures {
		if strings.HasPrefix(enc.Type, "image/") && enc.URL != "" {
			u := enc.URL
			return &u
		}
	}
	for _, html := range []string{item.Content, item.Description} {
		m := imgSrc.FindStringSubmatch(html)
		if m == nil || !strings.HasPrefix(m[1], "http") || strings.HasSuffix(strings.ToLower(m[1]), ".gif") {
			continue
		}
		u := m[1]
		return &u
	}
	return nil
}

// titleFromText makes a title of a post that has none: its first line, cut after a whole word
// near titleChars, with an ellipsis when it goes on.
func titleFromText(text string) string {
	line, _, _ := strings.Cut(strings.TrimSpace(text), "\n")
	line = strings.TrimSpace(line)
	r := []rune(line)
	if len(r) <= titleChars {
		return line
	}
	cut := string(r[:titleChars])
	if i := strings.LastIndexAny(cut, " \t"); i > titleChars/2 {
		cut = cut[:i]
	}
	return strings.TrimRight(cut, " ,;:.-") + "…"
}
