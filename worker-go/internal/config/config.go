// Package config reads the worker's environment, one-to-one with the Python
// worker: same variables, same defaults.
//
// Every variable app/ reads, with what it gets when unset:
//
//	DATABASE_URL           postgresql+psycopg://betterread:betterread@db:5432/betterread (app/db.py)
//	OLLAMA_HOST            http://host.docker.internal:11434 (app/ollama_client.py)
//	OLLAMA_TIMEOUT         180 seconds (app/ollama_client.py)
//	POLL_INTERVAL_MINUTES  30 (app/scheduler.py)
//	SCORE_THRESHOLD        0.35 (app/pipeline.py)
//	SCORING_BATCH_SIZE     8, floored at 1 (app/pipeline.py)
//	SCORING_SNIPPET_CHARS  2000 (app/pipeline.py)
//	SCORING_MODEL          llama3.2:3b (app/pipeline.py)
//	SUMMARY_MODEL          llama3.2:3b (app/pipeline.py)
//	HIGH_SCORE_NOTIFY      0.8 (app/pipeline.py) — not read here yet
//	LOG_FORMAT             unset = human-readable text; "json" = one JSON object per line (app/__init__.py)
//	FLASK_SECRET_KEY       dev-secret-change-me (app/__init__.py) — web tier only, never the worker
//	RUN_SCHEDULER_IN_WEB   unset (app/__init__.py) — web tier only: "1" hosts APScheduler in gunicorn
//	WERKZEUG_RUN_MAIN      unset (app/__init__.py) — Flask dev-server reloader marker only
//	OIDC_ISSUER            unset = SSO disabled (app/views/oidc.py) — login screen only
//	OIDC_NAME              "SSO" (app/views/oidc.py) — login screen only
//	OIDC_CLIENT_ID         no default; required alongside OIDC_ISSUER (app/views/oidc.py) — login screen only
//	OIDC_CLIENT_SECRET     no default; required alongside OIDC_ISSUER (app/views/oidc.py) — login screen only
//	OIDC_REDIRECT_URI      no default; required alongside OIDC_ISSUER (app/views/oidc.py) — login screen only
package config

import (
	"os"
)

// Config is the worker's view of the environment, resolved once at startup.
type Config struct {
	DatabaseURL         string  // pgx DSN — SQLAlchemy's "+driver" stripped off
	OllamaHost          string  // base URL of the OpenAI-compatible endpoint
	OllamaTimeout       int     // seconds per call
	PollIntervalMinutes int     // cadence of poll_feeds and run_pipeline
	ScoreThreshold      float64 // below this an article is hidden instead of summarized
	ScoringBatchSize    int     // articles per scoring call, at least 1
	ScoringSnippetChars int     // chars of article text fed to the scorer
	ScoringModel        string
	SummaryModel        string
	LogFormat           string // "json" for structured logs, anything else for text
}

// Load resolves a Config from an environment lookup (os.Getenv in FromEnv). An
// unparsable number is an error naming its variable, where Python would raise.
func Load(getenv func(string) string) (Config, error) {
	cfg := Config{
		DatabaseURL:  pgxDSN(str(getenv, "DATABASE_URL", "postgresql+psycopg://betterread:betterread@db:5432/betterread")),
		OllamaHost:   str(getenv, "OLLAMA_HOST", "http://host.docker.internal:11434"),
		ScoringModel: str(getenv, "SCORING_MODEL", "llama3.2:3b"),
		SummaryModel: str(getenv, "SUMMARY_MODEL", "llama3.2:3b"),
		LogFormat:    str(getenv, "LOG_FORMAT", ""),
	}

	var err error
	if cfg.OllamaTimeout, err = intFrom(getenv, "OLLAMA_TIMEOUT", 180); err != nil {
		return Config{}, err
	}
	if cfg.PollIntervalMinutes, err = intFrom(getenv, "POLL_INTERVAL_MINUTES", 30); err != nil {
		return Config{}, err
	}
	if cfg.ScoringSnippetChars, err = intFrom(getenv, "SCORING_SNIPPET_CHARS", 2000); err != nil {
		return Config{}, err
	}
	if cfg.ScoringBatchSize, err = intFrom(getenv, "SCORING_BATCH_SIZE", 8); err != nil {
		return Config{}, err
	}
	if cfg.ScoreThreshold, err = floatFrom(getenv, "SCORE_THRESHOLD", 0.35); err != nil {
		return Config{}, err
	}

	// app/pipeline.py: max(1, int(SCORING_BATCH_SIZE)) — 1 is one call per article.
	if cfg.ScoringBatchSize < 1 {
		cfg.ScoringBatchSize = 1
	}
	return cfg, nil
}

// FromEnv loads the real process environment.
func FromEnv() (Config, error) { return Load(os.Getenv) }
