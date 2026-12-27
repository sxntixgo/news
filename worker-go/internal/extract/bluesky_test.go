package extract

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// fakeBluesky plays the public AppView and a news site. posts maps a post's at:// URI to what
// getPosts says of it; asked records every request.
func fakeBluesky(t *testing.T, posts map[string]any) (*Fetcher, string, *[]string) {
	t.Helper()
	var asked []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked = append(asked, r.URL.Path)
		switch r.URL.Path {
		case "/xrpc/com.atproto.identity.resolveHandle":
			if r.URL.Query().Get("handle") != "someone.bsky.social" {
				http.Error(w, `{"error":"InvalidRequest"}`, http.StatusBadRequest)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]string{"did": "did:plc:abc"})
		case "/xrpc/app.bsky.feed.getPosts":
			found := []any{}
			if p, ok := posts[r.URL.Query().Get("uris")]; ok {
				found = append(found, p)
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"posts": found})
		case "/health-lab/pill":
			_, _ = io.WriteString(w, archivedPage)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	f := &Fetcher{Client: srv.Client(), Log: slog.New(slog.NewTextHandler(io.Discard, nil)), Bluesky: srv.URL}
	return f, srv.URL, &asked
}

const postURI = "at://did:plc:abc/app.bsky.feed.post/3abc"

func TestABlueskyPostIsReadWithTheArticleItsCardLinks(t *testing.T) {
	// The post's handle is resolved, then the post read; its link card leads to the article.
	posts := map[string]any{}
	f, base, asked := fakeBluesky(t, posts)
	posts[postURI] = map[string]any{
		"record": map[string]any{"text": "Good news from the trial."},
		"embed":  map[string]any{"$type": "app.bsky.embed.external#view", "external": map[string]any{"uri": base + "/health-lab/pill", "thumb": "https://cdn.example/t.jpg"}},
	}
	text, og, source := f.Extract(context.Background(), "https://bsky.app/profile/someone.bsky.social/post/3abc", "Good news from the trial.", "")
	if source != SourceBluesky {
		t.Fatalf("source %q, text %q", source, text)
	}
	if !strings.HasPrefix(text, "Good news from the trial.\n\n") || !strings.Contains(text, "binds metals such as plutonium") {
		t.Errorf("text = %q, want the post, then the article", text)
	}
	if og != "https://img.example/p.jpg" { // the article's own picture wins over the card's
		t.Errorf("og = %q", og)
	}
	if strings.Join(*asked, " ") != "/xrpc/com.atproto.identity.resolveHandle /xrpc/app.bsky.feed.getPosts /health-lab/pill" {
		t.Errorf("asked %v", *asked)
	}
}

func TestABlueskyPostLinkingInItsTextIsReadWithTheArticle(t *testing.T) {
	posts := map[string]any{}
	f, base, _ := fakeBluesky(t, posts)
	posts[postURI] = map[string]any{"record": map[string]any{
		"text":   "Read this: example.org/pill",
		"facets": []any{map[string]any{"features": []any{map[string]any{"$type": "app.bsky.richtext.facet#link", "uri": base + "/health-lab/pill"}}}},
	}}
	text, _, source := f.Extract(context.Background(), "https://bsky.app/profile/did:plc:abc/post/3abc", "", "")
	if source != SourceBluesky || !strings.Contains(text, "binds metals") {
		t.Fatalf("source %q, text %q", source, text)
	}
}

func TestABlueskyPostWithoutALinkIsItsOwnText(t *testing.T) {
	posts := map[string]any{postURI: map[string]any{"record": map[string]any{"text": "  Good   morning  "}}}
	f, _, _ := fakeBluesky(t, posts)
	text, _, source := f.Extract(context.Background(), "https://bsky.app/profile/did:plc:abc/post/3abc", "feed text", "")
	if source != SourceFeedContent || text != "Good morning" {
		t.Fatalf("source %q, text %q", source, text)
	}
}

func TestABlueskyPostWhoseLinkCannotBeReadIsItsOwnText(t *testing.T) {
	posts := map[string]any{}
	f, base, _ := fakeBluesky(t, posts)
	posts[postURI] = map[string]any{
		"record": map[string]any{"text": "Look at this."},
		"embed":  map[string]any{"$type": "app.bsky.embed.external#view", "external": map[string]any{"uri": base + "/gone"}},
	}
	text, _, source := f.Extract(context.Background(), "https://bsky.app/profile/did:plc:abc/post/3abc", "", "")
	if source != SourceFeedContent || text != "Look at this." {
		t.Fatalf("source %q, text %q", source, text)
	}
}

func TestWhenTheBlueskyAPIHasNothingTheFeedIsRead(t *testing.T) {
	f, _, _ := fakeBluesky(t, map[string]any{})
	for _, page := range []string{
		"https://bsky.app/profile/unknown.example/post/3abc", // the handle doesn't resolve
		"https://bsky.app/profile/did:plc:abc/post/3abc",     // no such post
	} {
		text, _, source := f.Extract(context.Background(), page, "feed text", "")
		if source != SourceFeedContent || text != "feed text" {
			t.Errorf("%s: source %q, text %q", page, source, text)
		}
	}
	empty := map[string]any{postURI: map[string]any{"record": map[string]any{"text": ""}}}
	f, _, _ = fakeBluesky(t, empty)
	if text, _, source := f.Extract(context.Background(), "https://bsky.app/profile/did:plc:abc/post/3abc", "feed text", ""); source != SourceFeedContent || text != "feed text" {
		t.Errorf("an empty post: source %q, text %q", source, text)
	}
}
