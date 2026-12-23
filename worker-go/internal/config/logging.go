package config

import (
	"io"
	"log/slog"
	"strings"
)

// NewLogger is the process logger: LOG_FORMAT=json switches to a JSON handler
// (the old Flask app factory's JsonFormatter), anything else stays human-readable text.
// INFO matches the level the old Flask app factory sets on the root logger.
func NewLogger(format string, w io.Writer) *slog.Logger {
	opts := &slog.HandlerOptions{Level: slog.LevelInfo}
	if strings.EqualFold(format, "json") {
		return slog.New(slog.NewJSONHandler(w, opts))
	}
	return slog.New(slog.NewTextHandler(w, opts))
}
