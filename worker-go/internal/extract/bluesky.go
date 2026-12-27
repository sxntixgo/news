package extract

// Bluesky: a post's page is an app that needs JavaScript, so the post is read from the
// public API instead. When the post links an article (a link card, or a link in its text),
// the article is what gets read, with the post before it.

import (
	"context"
	"encoding/json"
	"net/url"
	"strings"
)

// SourceBluesky marks an article read from the page a Bluesky post links to.
const SourceBluesky = "bluesky_link"

// blueskyPost is what app.bsky.feed.getPosts says of one post, as far as reading it goes.
type blueskyPost struct {
	Record struct {
		Text   string `json:"text"`
		Facets []struct {
			Features []struct {
				Type string `json:"$type"`
				URI  string `json:"uri"`
			} `json:"features"`
		} `json:"facets"`
	} `json:"record"`
	Embed *struct {
		Type     string `json:"$type"`
		External *struct {
			URI   string `json:"uri"`
			Thumb string `json:"thumb"`
		} `json:"external"`
	} `json:"embed"`
}

// blueskyPostAt reads a post through the public API (f.Bluesky); nil when it can't.
// The page's address names its author by handle or DID: a handle is resolved first.
func (f *Fetcher) blueskyPostAt(ctx context.Context, pageURL string) *blueskyPost {
	m := appOnlyRE.FindStringSubmatch(pageURL)
	if m == nil || f.Bluesky == "" {
		return nil
	}
	api := strings.TrimRight(f.Bluesky, "/") + "/xrpc/"
	author, rkey := m[1], m[2]
	if !strings.HasPrefix(author, "did:") {
		var who struct {
			DID string `json:"did"`
		}
		if !f.getJSON(ctx, api+"com.atproto.identity.resolveHandle?handle="+url.QueryEscape(author), &who) || who.DID == "" {
			return nil
		}
		author = who.DID
	}
	var got struct {
		Posts []blueskyPost `json:"posts"`
	}
	uri := "at://" + author + "/app.bsky.feed.post/" + rkey
	if !f.getJSON(ctx, api+"app.bsky.feed.getPosts?uris="+url.QueryEscape(uri), &got) || len(got.Posts) == 0 {
		return nil
	}
	return &got.Posts[0]
}

func (f *Fetcher) getJSON(ctx context.Context, u string, into any) bool {
	body := f.fetch(ctx, u, BotUA, "")
	return body != "" && json.Unmarshal([]byte(body), into) == nil
}

// link is the article the post points to: its link card, else the first link in its text.
func (p *blueskyPost) link() (uri, thumb string) {
	if p.Embed != nil && p.Embed.External != nil && strings.HasPrefix(p.Embed.External.URI, "http") {
		return p.Embed.External.URI, p.Embed.External.Thumb
	}
	for _, facet := range p.Record.Facets {
		for _, feat := range facet.Features {
			if feat.Type == "app.bsky.richtext.facet#link" && strings.HasPrefix(feat.URI, "http") {
				return feat.URI, ""
			}
		}
	}
	return "", ""
}

// blueskyExtract reads a Bluesky post: the article it links to, after the post's own words,
// else the post alone. ok is false when the API gave nothing to read.
func (f *Fetcher) blueskyExtract(ctx context.Context, pageURL string) (text, og, source string, ok bool) {
	post := f.blueskyPostAt(ctx, pageURL)
	if post == nil {
		return "", "", "", false
	}
	words := clean(post.Record.Text)
	if link, thumb := post.link(); link != "" && !appOnlyRE.MatchString(link) {
		article, articleOG, articleSource := f.Extract(ctx, link, "", "")
		if articleSource != SourceNone && chars(article) >= MinUsefulChars {
			if articleOG == "" {
				articleOG = thumb
			}
			if words != "" {
				article = words + "\n\n" + article
			}
			return article, articleOG, SourceBluesky, true
		}
	}
	if words == "" {
		return "", "", "", false
	}
	return words, "", SourceFeedContent, true
}
