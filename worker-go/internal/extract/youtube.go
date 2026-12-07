package extract

import (
	"regexp"
	"strings"
)

var videoIDREs = []*regexp.Regexp{
	regexp.MustCompile(`[?&]v=([A-Za-z0-9_-]{11})`),
	regexp.MustCompile(`youtu\.be/([A-Za-z0-9_-]{11})`),
	regexp.MustCompile(`youtube\.com/(?:embed|shorts|live)/([A-Za-z0-9_-]{11})`),
}

// VideoID is youtube.video_id.
func VideoID(u string) string {
	if u == "" || !strings.Contains(strings.ToLower(u), "youtu") {
		return ""
	}
	for _, rx := range videoIDREs {
		if m := rx.FindStringSubmatch(u); m != nil {
			return m[1]
		}
	}
	return ""
}

// IsYouTube is youtube.is_youtube.
func IsYouTube(u string) bool { return VideoID(u) != "" }

// Transcript is youtube.transcript. Python uses the unofficial youtube-transcript-api, which
// has no maintained Go equivalent; until one is chosen this returns "" (no captions), which is
// the path Python already takes whenever that API fails: summarize the feed's description.
// Known gap, listed in docs/plans/2026-12-04-go-worker-plan.md before cut-over.
func Transcript(string) string { return "" }
