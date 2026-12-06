package web

// app/presenters.py: what the reader sees, decided once for every client: reading time, the
// headline after de-clickbait, and the article body as classified blocks.

import (
	"regexp"
	"strings"

	"github.com/sxntixgo/news/worker-go/internal/contentfilter"
)

const pyWS = `[\t-\r\x{1c}-\x{1f}\p{Z}\x{85}]`

// pyRE translates Python's Unicode \s and \d for RE2.
func pyRE(re string) *regexp.Regexp {
	re = strings.ReplaceAll(re, `[^\s]`, `[^\t-\r\x{1c}-\x{1f}\p{Z}\x{85}]`)
	re = strings.ReplaceAll(re, `\s`, pyWS)
	re = strings.ReplaceAll(re, `\d`, `\p{Nd}`)
	return regexp.MustCompile(re)
}

var (
	readTimeRE = pyRE(`(?i)-?\s*(\d+)\s*min(?:uto)?s?\s*(?:de\s+)?(?:read(?:ing)?|lectura)` +
		`|lectura\s*[:\-]?\s*\d+\s*min` +
		`|tiempo\s+de\s+lectura\b`)
	digitsRE  = pyRE(`\d+`)
	bulletRE  = pyRE(`^[-*•‣◦∙·–—]\s+(.+)$`)
	twitterRE = pyRE(`(?i)^https?://(?:www\.|mobile\.)?(?:twitter|x)\.com/` +
		`[A-Za-z0-9_]+/status/\d+(?:\?[^\s]*)?/?$`)
	instagramRE = pyRE(`(?i)^https?://(?:www\.)?instagram\.com/(?:p|reel|tv)/` +
		`[A-Za-z0-9_-]+/?(?:\?[^\s]*)?$`)
)

var (
	strip = contentfilter.PyStrip
)

// readingTime is extract_reading_time: the minutes as a digit string, or nil.
func readingTime(text string) any {
	m := readTimeRE.FindString(text)
	if m == "" {
		return nil
	}
	if d := digitsRE.FindString(m); d != "" {
		return d
	}
	return nil
}

func embedMatch(line string) (string, bool) {
	if twitterRE.MatchString(line) {
		return "twitter", true
	}
	if instagramRE.MatchString(line) {
		return "instagram", true
	}
	return "", false
}

// pyLower is str.lower(); Go's ToLower agrees for everything a headline holds.
func pyLower(s string) string { return strings.ToLower(s) }

func runePrefix(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		return string(r[:n])
	}
	return s
}

// cleanContent drops reading-time furniture and a leading line repeating the title or description.
func cleanContent(text, title, description string) string {
	var cleaned []string
	titleNorm := pyLower(strip(title))
	descNorm := runePrefix(pyLower(strip(description)), 120)
	for _, line := range strings.Split(text, "\n") {
		s := strip(line)
		if s == "" || readTimeRE.MatchString(s) {
			continue
		}
		sn := pyLower(s)
		if len(cleaned) == 0 && titleNorm != "" && (sn == titleNorm || strings.HasPrefix(sn, titleNorm)) {
			continue
		}
		if len(cleaned) == 0 && descNorm != "" && strings.HasPrefix(sn, runePrefix(descNorm, 60)) {
			continue
		}
		cleaned = append(cleaned, s)
	}
	return strings.Join(cleaned, "\n")
}

type block = map[string]any

// toBlocks is to_blocks: paragraphs, bullet runs and embeds, with their aside kind.
func toBlocks(text string, kinds []string) []block {
	var blocks []block
	var current *[]string
	idx := -1
	for _, line := range strings.Split(text, "\n") {
		s := strip(line)
		if s == "" {
			continue
		}
		idx++
		kind := ""
		if idx < len(kinds) {
			kind = kinds[idx]
		}
		withKind := func(b block) block {
			if kind != "" {
				b["aside"] = kind
			}
			return b
		}
		if platform, ok := embedMatch(s); ok {
			current = nil
			blocks = append(blocks, withKind(block{"type": "embed", "platform": platform, "url": s}))
			continue
		}
		m := bulletRE.FindStringSubmatch(s)
		switch {
		case m != nil && current != nil && asideOf(blocks[len(blocks)-1]) == kind:
			*current = append(*current, strip(m[1]))
			blocks[len(blocks)-1]["items"] = *current
		case m != nil:
			items := []string{strip(m[1])}
			current = &items
			blocks = append(blocks, withKind(block{"type": "ul", "items": items}))
		default:
			current = nil
			blocks = append(blocks, withKind(block{"type": "p", "text": s}))
		}
	}
	return blocks
}

func asideOf(b block) string {
	k, _ := b["aside"].(string)
	return k
}

// groupBlocks collapses consecutive blocks of one aside kind into a foldable group.
func groupBlocks(blocks []block) []map[string]any {
	groups := []map[string]any{}
	lastKind := "\x00"
	for _, b := range blocks {
		kind := asideOf(b)
		if len(groups) > 0 && kind == lastKind {
			g := groups[len(groups)-1]
			g["blocks"] = append(g["blocks"].([]block), b)
			continue
		}
		var aside, label any
		if kind != "" {
			aside = kind
			if l, ok := contentfilter.Labels[kind]; ok {
				label = l
			} else {
				label = "Aside"
			}
		}
		groups = append(groups, map[string]any{"aside": aside, "label": label, "blocks": []block{b}})
		lastKind = kind
	}
	return groups
}

// contentBlocks is content_blocks: grouped blocks plus how many were classified as padding.
func contentBlocks(text, mode string, storedAsides []byte) ([]map[string]any, int) {
	if mode == "off" {
		return groupBlocks(toBlocks(text, nil)), 0
	}
	var lines []string
	for _, ln := range strings.Split(text, "\n") {
		if s := strip(ln); s != "" {
			lines = append(lines, s)
		}
	}
	kinds := contentfilter.Classify(lines, contentfilter.LoadStored(storedAsides))
	blocks := toBlocks(text, kinds)
	n := 0
	for _, b := range blocks {
		if asideOf(b) != "" {
			n++
		}
	}
	return groupBlocks(blocks), n
}

// resolveTitle is resolve_title: (title to show, original beneath or nil).
func resolveTitle(title string, cleanTitle *string, wasClickbait *bool, declickbait bool) (string, any) {
	if !declickbait {
		return title, nil
	}
	clean := ""
	if cleanTitle != nil {
		clean = strip(*cleanTitle)
	}
	if clean == "" || wasClickbait == nil || !*wasClickbait || clean == title {
		return title, nil
	}
	return clean, title
}
