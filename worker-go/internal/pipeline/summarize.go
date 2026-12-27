package pipeline

import (
	"context"
	"fmt"
	"strings"

	"github.com/sxntixgo/news/worker-go/internal/contentfilter"
	"github.com/sxntixgo/news/worker-go/internal/extract"
	"github.com/sxntixgo/news/worker-go/internal/prompts"
)

type scoredArticle struct {
	ID                                 int
	URL, Title                         string
	Snippet, FeedContent, ThumbnailURL *string
}

func deref(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

// nullIfEmpty stores "" as NULL, where Python passed None.
func nullIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// extractBody is _extract_body: captions first for YouTube, else the extraction chain.
func (r *Runner) extractBody(ctx context.Context, a scoredArticle) (string, string, string) {
	if extract.IsYouTube(a.URL) {
		if captions := extract.Transcript(a.URL); captions != "" {
			return captions, "", extract.SourceYouTube
		}
		r.Log.Info(fmt.Sprintf("No transcript for %s — falling back to the description", a.URL))
	}
	f := r.Fetcher
	if f == nil {
		f = extract.NewFetcher(r.Log)
		f.Archive = r.Cfg.ArchiveURL
		f.Bluesky = r.Cfg.BlueskyAPI
	}
	return f.Extract(ctx, a.URL, deref(a.FeedContent), deref(a.Snippet))
}

// SummarizeScored is summarize_scored_articles: up to 20 scored articles get a body, a
// summary and (optionally) a de-clickbaited title and aside spans. An article whose summary
// comes back empty stays 'scored' so the next run retries it.
func (r *Runner) SummarizeScored(ctx context.Context) (int, error) {
	pool := r.DB.Pool()
	rows, err := pool.Query(ctx, `SELECT id, url, title, raw_snippet, feed_content, thumbnail_url
		FROM articles WHERE status='scored' LIMIT 20`)
	if err != nil {
		return 0, err
	}
	var arts []scoredArticle
	for rows.Next() {
		var a scoredArticle
		if err := rows.Scan(&a.ID, &a.URL, &a.Title, &a.Snippet, &a.FeedContent, &a.ThumbnailURL); err != nil {
			rows.Close()
			return 0, err
		}
		arts = append(arts, a)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	model := r.ModelFor(ctx, "summary")
	transcriptModel := r.ModelFor(ctx, "transcript")
	asideModel := r.ModelFor(ctx, "asides")
	base := r.BaseURL(ctx)
	declickbait := r.setting(ctx, "declickbait_enabled") == "1"
	filterLLM := r.setting(ctx, "content_filter_llm") == "1"

	done := 0
	for _, a := range arts {
		fullText, og, source := r.extractBody(ctx, a)
		// Nothing to read (a walled page with no archived copy): the summary works from the
		// headline rather than from an empty prompt the model would fill in by itself.
		text := fullText
		if strings.TrimSpace(text) == "" {
			text = a.Title
		}
		summary, haveSummary := "", false
		cleanTitle, wasClickbait := "", 0

		if source == extract.SourceYouTube {
			summary, _, haveSummary = r.LLM.Generate(ctx, prompts.TranscriptSummarization(fullText, a.Title),
				transcriptModel, false, base, "summary")
		} else if declickbait {
			_, res, ok := r.LLM.Generate(ctx, prompts.SummarizationWithTitle(text, a.Title), model, true, base, "")
			if s := strings.TrimSpace(pyStrOr(res["summary"])); ok && res != nil && s != "" {
				summary, haveSummary = s, true
				cleanTitle, wasClickbait = CleanTitleFrom(res, a.Title)
			} else {
				r.Log.Warn(fmt.Sprintf("De-clickbait response unusable for article id=%d — retrying with plain summarization", a.ID))
			}
		}
		if !haveSummary {
			summary, _, haveSummary = r.LLM.Generate(ctx, prompts.Summarization(text), model, false, base, "")
		}
		if !haveSummary || strings.TrimSpace(summary) == "" {
			r.Log.Warn(fmt.Sprintf("Summarization produced nothing for article id=%d; leaving it scored so the next run retries it", a.ID))
			continue
		}
		var spans *string
		if filterLLM {
			spans = r.detectAsides(ctx, fullText, asideModel, base)
		}
		thumb := deref(a.ThumbnailURL)
		if thumb == "" {
			thumb = og
		}
		if _, err := pool.Exec(ctx, `UPDATE articles SET full_text=$1, summary=$2, thumbnail_url=$3,
			clean_title=$4, title_was_clickbait=$5, aside_spans=CAST($6 AS jsonb), extract_source=$7,
			status='summarized' WHERE id=$8`,
			fullText, strings.TrimSpace(summary), nullIfEmpty(thumb), nullIfEmpty(cleanTitle), wasClickbait == 1,
			spans, source, a.ID); err != nil {
			r.Log.Error(fmt.Sprintf("Error summarizing article id=%d: %v", a.ID, err))
			continue
		}
		done++
		note := ""
		if cleanTitle != "" {
			note = " (title de-clickbaited)"
		}
		r.Log.Info(fmt.Sprintf("Summarized article id=%d%s", a.ID, note))
	}
	return done, nil
}

// detectAsides is _detect_asides: best-effort, so any failure is nil (NULL spans).
func (r *Runner) detectAsides(ctx context.Context, fullText, model, base string) *string {
	var paragraphs []string
	for _, ln := range strings.Split(fullText, "\n") {
		if s := strings.TrimSpace(ln); s != "" {
			paragraphs = append(paragraphs, s)
		}
	}
	if len(paragraphs) < 3 {
		return nil
	}
	_, res, ok := r.LLM.Generate(ctx, prompts.Aside(paragraphs), model, true, base, "asides")
	if !ok || res == nil {
		r.Log.Warn("Aside detection returned no usable JSON")
		return nil
	}
	return contentfilter.DumpSpans(contentfilter.SpansFromLLM(res, paragraphs))
}
