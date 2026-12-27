package extract

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const archivedPage = `<html><head><title>Pill trial</title><meta property="og:image" content="https://img.example/p.jpg"></head><body>
<article><h1>Pill designed to remove radioactive metals well tolerated in first human trial</h1>
<p>A pill designed to remove radioactive metals from the body was well tolerated by the people who took it in the first trial in humans, researchers report.</p>
<p>The drug binds metals such as plutonium and americium in the gut and blood, and the body then clears them, which is what the next trial sets out to measure.</p>
<p>Until now the only treatment has been given by injection in a clinic, which is hard to do for many people at once after an accident.</p>
</article></body></html>`

// site answers like a bot wall (403) and archive like the Wayback Machine; both record their paths.
func walledSite(t *testing.T, archived bool) (*Fetcher, string, *[]string) {
	t.Helper()
	var asked []string
	site := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked = append(asked, "site "+r.URL.Path)
		w.WriteHeader(http.StatusForbidden)
		_, _ = io.WriteString(w, "<html><title>Just a moment...</title></html>")
	}))
	t.Cleanup(site.Close)
	archive := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked = append(asked, "archive "+r.URL.RequestURI())
		if !archived {
			http.NotFound(w, r)
			return
		}
		_, _ = io.WriteString(w, archivedPage)
	}))
	t.Cleanup(archive.Close)
	f := &Fetcher{Client: site.Client(), Log: slog.New(slog.NewTextHandler(io.Discard, nil)), Archive: archive.URL + "/"}
	return f, site.URL + "/health-lab/pill", &asked
}

func TestAPageTheSiteRefusesComesFromTheArchive(t *testing.T) {
	f, page, asked := walledSite(t, true)
	text, og, source := f.Extract(context.Background(), page, "Article URL: "+page+" Points: 3 # Comments: 0", "")
	if source != SourceArchive || !strings.Contains(text, "binds metals such as plutonium") {
		t.Fatalf("source %q, text %q", source, text)
	}
	if og != "https://img.example/p.jpg" {
		t.Errorf("og = %q", og)
	}
	last := (*asked)[len(*asked)-1]
	if last != "archive /web/29991231000000id_/"+page {
		t.Errorf("archive asked for %q", last)
	}
}

func TestWithoutAnArchivedCopyAStubIsNotTheBody(t *testing.T) {
	f, page, _ := walledSite(t, false)
	stub := "Article URL: " + page + " Comments URL: https://news.ycombinator.com/item?id=1 Points: 3 # Comments: 0"
	text, _, source := f.Extract(context.Background(), page, stub, stub)
	if text != "" || source != SourceNone {
		t.Fatalf("got %q from %q, want nothing", text, source)
	}
}

func TestNoArchiveConfiguredAsksNoArchive(t *testing.T) {
	f, page, asked := walledSite(t, true)
	f.Archive = ""
	if _, _, source := f.Extract(context.Background(), page, "The feed's own body.", ""); source != SourceFeedContent {
		t.Fatalf("source %q", source)
	}
	for _, a := range *asked {
		if strings.HasPrefix(a, "archive") {
			t.Fatalf("asked the archive: %v", *asked)
		}
	}
}

// A Bluesky post's page needs JavaScript; its text comes from the feed, and the page is never asked for.
func TestABlueskyPostIsReadFromTheFeed(t *testing.T) {
	f, _, asked := walledSite(t, true)
	post := "https://bsky.app/profile/someone.bsky.social/post/3abc"
	text, _, source := f.Extract(context.Background(), post, "The night buses run every fifteen minutes now.", "")
	if source != SourceFeedContent || text != "The night buses run every fifteen minutes now." {
		t.Fatalf("source %q, text %q", source, text)
	}
	if len(*asked) != 0 {
		t.Errorf("asked %v, want nothing", *asked)
	}
	if _, _, source := f.Extract(context.Background(), post, "", ""); source != SourceNone {
		t.Errorf("an empty post: source %q, want none", source)
	}
}
