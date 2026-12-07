package config

import (
	"fmt"
	"strconv"
	"strings"
)

// str returns the environment's value of key, or def when unset or empty.
func str(getenv func(string) string, key, def string) string {
	if v := getenv(key); v != "" {
		return v
	}
	return def
}

// intFrom reads a required-to-be-numeric setting; an unparsable value names the
// variable rather than raising mid-pipeline the way Python's int() does.
func intFrom(getenv func(string) string, key string, def int) (int, error) {
	raw := getenv(key)
	if raw == "" {
		return def, nil
	}
	n, err := strconv.Atoi(raw)
	if err != nil {
		return 0, badValue(key, raw)
	}
	return n, nil
}

func floatFrom(getenv func(string) string, key string, def float64) (float64, error) {
	raw := getenv(key)
	if raw == "" {
		return def, nil
	}
	f, err := strconv.ParseFloat(raw, 64)
	if err != nil {
		return 0, badValue(key, raw)
	}
	return f, nil
}

func badValue(key, raw string) error {
	return fmt.Errorf("%s: invalid value %q", key, raw)
}

// pgxDSN turns a SQLAlchemy URL into one pgx understands by dropping the driver
// part of the scheme: postgresql+psycopg://… becomes postgresql://…. A URL with
// no "+driver" is already valid and passes through untouched.
func pgxDSN(url string) string {
	end := strings.Index(url, "://")
	if end < 0 {
		return url
	}
	scheme := url[:end]
	if plus := strings.IndexByte(scheme, '+'); plus >= 0 {
		return scheme[:plus] + url[end:]
	}
	return url
}
