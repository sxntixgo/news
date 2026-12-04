package llm

import (
	"context"
	"log/slog"
	"strings"
)

// BaseURL is pipeline.ollama_base: the endpoint for LLM calls — the Settings
// override when host and port are both set and compose a valid URL, else
// envDefault (config's OLLAMA_HOST). Read per call, never cached, so a Settings
// change applies on the next job with no restart. A getSetting error reads as an
// unset setting: Python would raise and skip the run; there is no error to return.
func BaseURL(ctx context.Context, getSetting func(key, def string) (string, error), envDefault string) string {
	host, port := setting(getSetting, "ollama_host"), setting(getSetting, "ollama_port")
	if host == "" || port == "" { // Python: not (host and port)
		return envDefault
	}
	base, err := ComposeBaseURL(host, port)
	if err != nil {
		slog.Warn("invalid Ollama host/port in settings; using default", "err", err, "endpoint", envDefault)
		return envDefault
	}
	return base
}

// setting is `(get_setting(db, key, "") or "").strip()` — missing, empty and a
// failed lookup all read as "". ctx-free by design: settings are a plain lookup.
func setting(getSetting func(key, def string) (string, error), key string) string {
	v, err := getSetting(key, "")
	if err != nil {
		return ""
	}
	return strings.TrimSpace(v)
}
