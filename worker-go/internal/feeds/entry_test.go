package feeds

import (
	"strings"
	"testing"

	"github.com/mmcdole/gofeed"
)

// parseFirstItem parses one RSS document and hands back its single item.
func parseFirstItem(t *testing.T, doc string) article {
	t.Helper()
	f, err := gofeed.NewParser().ParseString(doc)
	if err != nil {
		t.Fatalf("parse: %v\n%s", err, doc)
	}
	if len(f.Items) == 0 {
		t.Fatalf("no items in %s", doc)
	}
	return extractItem(f.Items[0])
}

func TestExtractItemFull(t *testing.T) {
	a := parseFirstItem(t, `<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel><title>f</title><item>
	<title>First post</title><link>http://example.invalid/a1</link>
	<guid>http://feeds.invalid/guid-1</guid>
	<description><![CDATA[<p>Hello <b>world</b></p>]]></description>
	<pubDate>Thu, 03 Dec 2026 10:00:00 +0000</pubDate>
	<content:encoded><![CDATA[Full body of the first post.]]></content:encoded>
</item></channel></rss>`)
	if a.guid != "http://feeds.invalid/guid-1" {
		t.Errorf("guid = %q", a.guid)
	}
	if a.url != "http://example.invalid/a1" || a.title != "First post" {
		t.Errorf("url/title = %q / %q", a.url, a.title)
	}
	if a.snippet != "Hello world" { // description HTML-stripped into the snippet
		t.Errorf("snippet = %q, want %q", a.snippet, "Hello world")
	}
	if a.body == nil || *a.body != "Full body of the first post." {
		t.Errorf("body = %+v", a.body)
	}
	if a.published == nil || a.published.Format("2006-01-02T15:04:05Z") != "2026-12-03T10:00:00Z" {
		t.Errorf("published = %v", a.published)
	}
}

func TestExtractItemFallbacks(t *testing.T) {
	a := parseFirstItem(t, `<rss version="2.0"><channel><title>f</title><item>
	<link>http://example.invalid/a</link>
	<description>Plain description.</description>
</item></channel></rss>`)
	if a.guid != "http://example.invalid/a" { // guid falls back to the link
		t.Errorf("guid = %q, want the link", a.guid)
	}
	if a.title != "Plain description." { // no <title>: the text's first words stand in
		t.Errorf("title = %q, want the description", a.title)
	}
	if a.snippet != "Plain description." || a.body == nil || *a.body != "Plain description." {
		t.Errorf("snippet/body = %q / %+v", a.snippet, a.body) // no content:encoded -> description is the body
	}
	if a.published != nil || a.thumbnail != nil {
		t.Errorf("published/thumbnail = %v / %v, want both unset", a.published, a.thumbnail)
	}

	bare := parseFirstItem(t, `<rss version="2.0"><channel><title>f</title><item>
	<title>x y z</title><link>http://e/x</link></item></channel></rss>`)
	if bare.snippet != "" || bare.body != nil { // nothing to show: empty snippet, NULL body
		t.Errorf("bare snippet/body = %q / %+v", bare.snippet, bare.body)
	}
}

func TestExtractItemDecodesDoubleEntities(t *testing.T) {
	a := parseFirstItem(t, `<rss version="2.0"><channel><title>f</title><item>
	<title>Tile&amp;#8217;s best tracker</title><link>http://e/1</link></item></channel></rss>`)
	if a.title != "Tile’s best tracker" { // the double-encoded case decode_entities fixes
		t.Errorf("title = %q", a.title)
	}
}

func TestExtractItemSnippetTruncated(t *testing.T) {
	a := parseFirstItem(t, `<rss version="2.0"><channel><title>f</title><item>
	<title>t</title><link>http://e/1</link><description>`+strings.Repeat("x", 700)+`</description></item></channel></rss>`)
	if len([]rune(a.snippet)) != 500 {
		t.Errorf("snippet is %d runes, want 500", len([]rune(a.snippet)))
	}
}

func TestExtractThumbnail(t *testing.T) {
	cases := []struct{ name, item, want string }{
		{"media thumbnail beats all", `<item>
			<media:thumbnail url="http://img/thumb.jpg"/>
			<media:content medium="image" url="http://img/content.jpg"/>
			<enclosure url="http://img/enc.jpg" type="image/jpeg"/>
			<description><![CDATA[<p><img src="http://img/html.png"></p>]]></description></item>`, "http://img/thumb.jpg"},
		{"media content when no thumbnail", `<item>
			<media:content medium="image" url="http://img/content.jpg"/>
			<enclosure url="http://img/enc.jpg" type="image/jpeg"/></item>`, "http://img/content.jpg"},
		{"enclosure when no media", `<item>
			<enclosure url="http://img/enc.jpg" type="image/jpeg"/></item>`, "http://img/enc.jpg"},
		{"non-http first img abandons that source", `<item><description><![CDATA[
			<p><img src="/relative.png"><img src="http://b/two.png"></p>]]></description></item>`, ""}, // feeds.py checks only the first <img> per blob, then moves on
		{"a .gif is not a thumbnail", `<item><description><![CDATA[
			<p><img src="http://a/one.gif"></p>]]></description></item>`, ""},
		{"html falls through from content to description", `<item>
			<content:encoded><![CDATA[<p><img src="/rel.png"></p>]]></content:encoded>
			<description><![CDATA[<p><img src="http://b/two.png"></p>]]></description></item>`, "http://b/two.png"},
		{"none to be found", `<item><title>t</title></item>`, ""},
	}
	for _, c := range cases {
		doc := `<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" ` +
			`xmlns:media="http://search.yahoo.com/mrss/"><channel><title>f</title>` + c.item + `</channel></rss>`
		a := parseFirstItem(t, doc)
		got := ""
		if a.thumbnail != nil {
			got = *a.thumbnail
		}
		if got != c.want {
			t.Errorf("%s: thumbnail = %q, want %q", c.name, got, c.want)
		}
	}
}

// hnrss.org's description is a stub, not a body: it must not become the snippet or the text.
func TestExtractItemDropsAnAggregatorStub(t *testing.T) {
	a := parseFirstItem(t, `<rss version="2.0"><channel><title>HN</title><item>
	<title>Pill designed to remove radioactive metals</title><link>https://example.org/pill</link>
	<description><![CDATA[
<p>Article URL: <a href="https://example.org/pill">https://example.org/pill</a></p>
<hr>
<p>Comments URL: <a href="https://news.ycombinator.com/item?id=51055663">https://news.ycombinator.com/item?id=51055663</a></p>
<p>Points: 203</p>
<p># Comments: 47</p>
]]></description>
</item></channel></rss>`)
	if a.snippet != "" || a.body != nil {
		t.Errorf("snippet %q, body %v: want neither", a.snippet, a.body)
	}
}

// A Bluesky feed (bsky.app/profile/<handle>/rss) gives each post its text and no title.
func TestABlueskyPostIsTitledByItsFirstWords(t *testing.T) {
	a := parseFirstItem(t, `<rss version="2.0"><channel><title>@someone.bsky.social - Someone</title><item>
	<link>https://bsky.app/profile/someone.bsky.social/post/3abc</link>
	<description>The new transit map is out, and the night buses finally run every fifteen minutes across the whole city, even on Sundays.

More in the thread.</description>
	<pubDate>Sat, 27 Dec 2026 10:00:00 +0000</pubDate>
	<guid isPermaLink="false">at://did:plc:abc/app.bsky.feed.post/3abc</guid>
</item></channel></rss>`)
	want := "The new transit map is out, and the night buses finally run every fifteen minutes across…"
	if a.title != want {
		t.Errorf("title = %q, want %q", a.title, want)
	}
	if a.body == nil || !strings.Contains(*a.body, "More in the thread.") {
		t.Errorf("body = %+v, want the whole post", a.body)
	}
	short := parseFirstItem(t, `<rss version="2.0"><channel><title>f</title><item>
	<link>https://bsky.app/profile/a/post/1</link><description>Good morning</description></item></channel></rss>`)
	if short.title != "Good morning" {
		t.Errorf("short title = %q", short.title)
	}
	content := parseFirstItem(t, `<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>f</title><item>
	<link>http://e/c</link><content:encoded><![CDATA[<p>Only a body here</p>]]></content:encoded></item></channel></rss>`)
	if content.title != "Only a body here" {
		t.Errorf("content title = %q", content.title)
	}
}

func TestTitleFromText(t *testing.T) {
	for in, want := range map[string]string{
		"":                        "",
		"  One line  ":            "One line",
		"First line\nsecond line": "First line",
		strings.Repeat("a", 120):  strings.Repeat("a", titleChars) + "…", // one long word is cut where it must be
	} {
		if got := titleFromText(in); got != want {
			t.Errorf("titleFromText(%q) = %q, want %q", in, got, want)
		}
	}
}
