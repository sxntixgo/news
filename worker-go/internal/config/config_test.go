package config

import (
	"strings"
	"testing"
)

// env builds an getenv-like lookup from a map, standing in for the process environment.
func env(pairs map[string]string) func(string) string {
	return func(key string) string { return pairs[key] }
}

func TestDefaultsMatchPython(t *testing.T) {
	cfg, err := Load(env(map[string]string{}))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	want := Config{
		DatabaseURL:         "postgresql://betterread:betterread@db:5432/betterread",
		OllamaHost:          "http://host.docker.internal:11434",
		OllamaTimeout:       180,
		PollIntervalMinutes: 30,
		ScoreThreshold:      0.35,
		ScoringBatchSize:    8,
		ScoringSnippetChars: 2000,
		ScoringModel:        "llama3.2:3b",
		SummaryModel:        "llama3.2:3b",
		LogFormat:           "",
		ArchiveURL:          "https://web.archive.org",
		BlueskyAPI:          "https://public.api.bsky.app",
	}
	if cfg != want {
		t.Errorf("defaults:\n got %+v\nwant %+v", cfg, want)
	}
}

func TestDatabaseURLStripsSQLAlchemyDriver(t *testing.T) {
	// The Python form carries a "+driver" pgx does not understand.
	cfg, err := Load(env(map[string]string{
		"DATABASE_URL": "postgresql+psycopg://u:p@127.0.0.1:15461/db",
	}))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if got, want := cfg.DatabaseURL, "postgresql://u:p@127.0.0.1:15461/db"; got != want {
		t.Errorf("DatabaseURL = %q, want %q", got, want)
	}

	cfg, err = Load(env(map[string]string{"DATABASE_URL": "postgres+pg8000://u@h/d"}))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if got, want := cfg.DatabaseURL, "postgres://u@h/d"; got != want {
		t.Errorf("DatabaseURL = %q, want %q", got, want)
	}
}

func TestEnvOverrides(t *testing.T) {
	cfg, err := Load(env(map[string]string{
		"OLLAMA_HOST":           "http://fake:1",
		"OLLAMA_TIMEOUT":        "10",
		"POLL_INTERVAL_MINUTES": "5",
		"SCORE_THRESHOLD":       "0.6",
		"SCORING_BATCH_SIZE":    "3",
		"SCORING_SNIPPET_CHARS": "500",
		"SCORING_MODEL":         "env-scorer:test",
		"SUMMARY_MODEL":         "env-summarizer:test",
		"LOG_FORMAT":            "json",
	}))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if cfg.OllamaHost != "http://fake:1" || cfg.OllamaTimeout != 10 {
		t.Errorf("ollama settings = %+v", cfg)
	}
	if cfg.PollIntervalMinutes != 5 || cfg.ScoreThreshold != 0.6 {
		t.Errorf("interval/threshold = %d/%g", cfg.PollIntervalMinutes, cfg.ScoreThreshold)
	}
	if cfg.ScoringBatchSize != 3 || cfg.ScoringSnippetChars != 500 {
		t.Errorf("batch/snippet = %+v", cfg)
	}
	if cfg.ScoringModel != "env-scorer:test" || cfg.SummaryModel != "env-summarizer:test" {
		t.Errorf("models = %+v", cfg)
	}
	if cfg.LogFormat != "json" {
		t.Errorf("LogFormat = %q, want json", cfg.LogFormat)
	}
}

func TestScoringBatchSizeHasFloorOfOne(t *testing.T) {
	// pipeline.py: max(1, int(SCORING_BATCH_SIZE)).
	for _, raw := range []string{"0", "-4"} {
		cfg, err := Load(env(map[string]string{"SCORING_BATCH_SIZE": raw}))
		if err != nil {
			t.Fatalf("Load(%s): %v", raw, err)
		}
		if cfg.ScoringBatchSize != 1 {
			t.Errorf("SCORING_BATCH_SIZE=%s gave %d, want 1", raw, cfg.ScoringBatchSize)
		}
	}
}

func TestInvalidValueNamesTheVariable(t *testing.T) {
	for key, raw := range map[string]string{"OLLAMA_TIMEOUT": "soon", "SCORE_THRESHOLD": "high"} {
		_, err := Load(env(map[string]string{key: raw}))
		if err == nil {
			t.Fatalf("expected an error for %s=%s", key, raw)
		}
		if !strings.Contains(err.Error(), key) {
			t.Errorf("error %q does not name %s", err, key)
		}
	}
}

func TestArchiveOffAsksNoArchive(t *testing.T) {
	cfg, err := Load(env(map[string]string{"ARCHIVE_URL": "off", "BLUESKY_API": "off"}))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if cfg.ArchiveURL != "" || cfg.BlueskyAPI != "" {
		t.Errorf("ArchiveURL, BlueskyAPI = %q, %q, want none", cfg.ArchiveURL, cfg.BlueskyAPI)
	}
}
