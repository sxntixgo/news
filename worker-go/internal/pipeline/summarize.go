package pipeline

import "context"

// SummarizeScored is summarize_scored_articles. Not ported yet: returns 0 so scoring can be
// judged on its own (test_scoring.py stubs summaries out as empty).
func (r *Runner) SummarizeScored(context.Context) (int, error) { return 0, nil }
