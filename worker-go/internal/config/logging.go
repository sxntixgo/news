package config

import (
	"io"
	"log/slog"
	"strings"
)

// NewLogger is the process logger: LOG_FORMAT=json switches to a JSON handler
// (app/__init__.py's JsonFormatter), anything else stays human-readable text.
// INFO matches the level app/__init__.py sets on the root logger.
func NewLogger(format string, w io.Writer) *slog.Logger {
	opts := &slog.HandlerOptions{Level: slog.LevelInfo}
	if strings.EqualFold(format, "json") {
		return slog.New(slog.NewJSONHandler(w, opts))
	}
	return slog.New(slog.NewTextHandler(w, opts))
}
