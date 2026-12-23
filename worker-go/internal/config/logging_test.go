package config

import (
	"strings"
	"testing"
)

func TestLoggerFormat(t *testing.T) {
	var out strings.Builder
	NewLogger("json", &out).Info("hi")
	if !strings.Contains(out.String(), `"msg":"hi"`) {
		t.Errorf("LOG_FORMAT=json did not emit JSON: %q", out.String())
	}

	out.Reset()
	NewLogger("", &out).Info("hi")
	logged := out.String()
	if strings.Contains(logged, `"msg"`) || !strings.Contains(logged, "msg=hi") {
		t.Errorf("default LOG_FORMAT did not emit text: %q", logged)
	}

	out.Reset()
	NewLogger("JSON", &out).Info("hi") // the old Flask app factory lowercases the value before comparing.
	if !strings.Contains(out.String(), `"msg":"hi"`) {
		t.Errorf("LOG_FORMAT=JSON did not emit JSON: %q", out.String())
	}
}

func TestLoggerStaysQuietBelowInfo(t *testing.T) {
	// the old Flask app factory sets the root logger to INFO, so DEBUG is dropped.
	var out strings.Builder
	NewLogger("", &out).Debug("hi")
	if out.Len() != 0 {
		t.Errorf("debug output = %q, want none", out.String())
	}
}
