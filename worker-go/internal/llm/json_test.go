package llm

import (
	"strings"
	"testing"
)

// _preview: short text passes through; long text keeps its first 900 and last
// 600 characters around the omission marker. Python counts characters, not
// bytes — the multibyte case is what a rune slice exists for.
func TestPreview(t *testing.T) {
	if got := preview("short"); got != "short" {
		t.Errorf("preview(short) = %q", got)
	}

	exact := strings.Repeat("a", previewChars)
	if got := preview(exact); got != exact {
		t.Error("preview of exactly PREVIEW_CHARS chars must be unchanged")
	}

	long := strings.Repeat("h", 1000) + strings.Repeat("m", 500) + strings.Repeat("t", 700)
	want := strings.Repeat("h", previewChars-previewTailChar) +
		"\n\n... [700 characters omitted] ...\n\n" + strings.Repeat("t", previewTailChar)
	if got := preview(long); got != want {
		t.Errorf("preview(long) = %.80q..., want %.80q...", got, want)
	}

	runes := strings.Repeat("é", previewChars+100) // 3400 bytes, but 1600 chars
	wantRunes := strings.Repeat("é", previewChars-previewTailChar) +
		"\n\n... [100 characters omitted] ...\n\n" + strings.Repeat("é", previewTailChar)
	if got := preview(runes); got != wantRunes {
		t.Errorf("preview sliced bytes, not characters: %.40q...", got)
	}
}
