// Package config reads the worker's environment, one-to-one with the Python
// worker: same variables, same defaults.
//
// Every variable  reads, with what it gets when unset:
//
//	DATABASE_URL           postgresql+psycopg://betterread:betterread@db:5432/betterread (db.py)
//	OLLAMA_HOST            http://host.docker.internal:11434 (app/ollama_client.py)
//	OLLAMA_TIMEOUT         180 seconds (ollama_client.py)
//	POLL_INTERVAL_MINUTES  30 (scheduler.py)
//	SCORE_THRESHOLD        0.35 (pipeline.py)
//	SCORING_BATCH_SIZE     8, floored at 1 (pipeline.py)
//	SCORING_SNIPPET_CHARS  2000 (pipeline.py)
//	SCORING_MODEL          llama3.2:3b (pipeline.py)
//	SUMMARY_MODEL          llama3.2:3b (pipeline.py)
//	HIGH_SCORE_NOTIFY      0.8 (pipeline.py) — not read here yet
//	LOG_FORMAT             unset = human-readable text; "json" = one JSON object per line (the old Flask app factory)
//	FLASK_SECRET_KEY       dev-secret-change-me (the old Flask app factory) — web tier only, never the worker
//	RUN_SCHEDULER_IN_WEB   unset (the old Flask app factory) — web tier only: "1" hosts APScheduler in gunicorn
//	WERKZEUG_RUN_MAIN      unset (the old Flask app factory) — Flask dev-server reloader marker only
//	OIDC_ISSUER            unset = SSO from the in-app settings (Settings → Single sign-on), if any; set = env wins
//	OIDC_NAME              "SSO" (views/oidc.py) — login screen only
//	OIDC_CLIENT_ID         no default; required alongside OIDC_ISSUER (views/oidc.py) — login screen only
//	OIDC_CLIENT_SECRET     no default; required alongside OIDC_ISSUER (views/oidc.py) — login screen only
//	OIDC_REDIRECT_URI      no default; required alongside OIDC_ISSUER (views/oidc.py) — login screen only
//	PUBLIC_URL             unset; in-app SSO's redirect URI is PUBLIC_URL + /login/sso/callback when OIDC_REDIRECT_URI is unset
//	NEWS_SSO_GROUPS        "news-admins=admin,news-users=user": groups claim → role, strongest first (gokit rolemap)
//	FLASK_SECRET_KEY       must be ≥ 32 chars for in-app SSO settings (it seals the stored client secret)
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
	// ArchiveURL is where a page the site refuses to serve is looked up (the Wayback
	// Machine); "off" never asks.
	ArchiveURL string
	// BlueskyAPI is where a Bluesky post, and the article it links to, is looked up (the
	// public AppView); "off" reads posts from the feed alone.
	BlueskyAPI string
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
		ArchiveURL:   str(getenv, "ARCHIVE_URL", "https://web.archive.org"),
		BlueskyAPI:   str(getenv, "BLUESKY_API", "https://public.api.bsky.app"),
	}
	if cfg.ArchiveURL == "off" {
		cfg.ArchiveURL = ""
	}
	if cfg.BlueskyAPI == "off" {
		cfg.BlueskyAPI = ""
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

	// pipeline.py: max(1, int(SCORING_BATCH_SIZE)) — 1 is one call per article.
	if cfg.ScoringBatchSize < 1 {
		cfg.ScoringBatchSize = 1
	}
	return cfg, nil
}

// FromEnv loads the real process environment.
func FromEnv() (Config, error) { return Load(os.Getenv) }
