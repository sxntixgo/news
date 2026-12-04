package prompts

import (
	"context"
	"strings"
)

// Kind is one entry of the closed story-kind vocabulary (app/kinds.py KINDS).
type Kind struct{ Slug, Desc string }

// Kinds is app/kinds.py KINDS, in order: the tagger takes the first that fits.
var Kinds = []Kind{
	{"fixture", "when or where to watch: kick-off times, TV channels, streaming, " +
		"line-ups announced before play, schedules, draw brackets"},
	{"live", "minute-by-minute or live-blog coverage of something still happening"},
	{"match-report", "what happened in a game or contest that has finished"},
	{"transfer", "signings, contracts, negotiations, squad moves and the rumours about them"},
	{"interview", "built around what someone said: quotes, a press conference, a statement"},
	{"analysis", "opinion, explainer, tactical breakdown, or an argument about what it means"},
	{"service", "practical instructions or numbers the reader would act on: prices, " +
		"how to apply for something, lottery results, weather, horoscopes, recipes"},
	{"listicle", "a ranked or numbered list as the point of the article"},
	{"news", "a reported event, and the fallback when nothing above fits"},
}

const defaultKind = "news"

// NormalizeKind is kinds.normalize: always one of the allowed slugs. With valid nil the built-in
// set and "news"; otherwise that set and its last entry as the fallback.
func NormalizeKind(raw any, valid []string) string {
	allowed, fallback := map[string]bool{}, defaultKind
	if valid == nil {
		for _, k := range Kinds {
			allowed[k.Slug] = true
		}
	} else {
		for _, v := range valid {
			allowed[v] = true
		}
		if len(valid) > 0 {
			fallback = valid[len(valid)-1]
		}
	}
	s, ok := raw.(string)
	if !ok {
		return fallback
	}
	slug := strings.ReplaceAll(strings.ReplaceAll(strings.ToLower(strings.TrimSpace(s)), "_", "-"), " ", "-")
	if allowed[slug] {
		return slug
	}
	return fallback
}

// pySplitLines is str.splitlines(): every line boundary Python recognises, no trailing empty line.
func pySplitLines(s string) []string {
	var out []string
	start := 0
	r := []rune(s)
	for i := 0; i < len(r); i++ {
		switch r[i] {
		case '\n', '\v', '\f', '\x1c', '\x1d', '\x1e', '\u0085', ' ', ' ':
			out = append(out, string(r[start:i]))
			start = i + 1
		case '\r':
			out = append(out, string(r[start:i]))
			if i+1 < len(r) && r[i+1] == '\n' {
				i++
			}
			start = i + 1
		}
	}
	if start < len(r) {
		out = append(out, string(r[start:]))
	}
	return out
}

// ParseKinds is prompt_overrides.parse_kinds: `slug — description` per line, any of four separators.
func ParseKinds(text string) []Kind {
	var out []Kind
	for _, line := range pySplitLines(text) {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		slug, desc := line, ""
		for _, sep := range []string{"—", " - ", "–", ":"} {
			if i := strings.Index(line, sep); i >= 0 {
				slug, desc = line[:i], line[i+len(sep):]
				break
			}
		}
		slug = strings.ReplaceAll(strings.ReplaceAll(strings.ToLower(strings.TrimSpace(slug)), " ", "-"), "_", "-")
		if slug != "" {
			out = append(out, Kind{slug, strings.TrimSpace(desc)})
		}
	}
	return out
}

// PromptBlockFrom is kinds.prompt_block_from: the vocabulary block for any kind list.
func PromptBlockFrom(vocab []Kind) string {
	lines := make([]string, len(vocab))
	for i, k := range vocab {
		lines[i] = "    " + k.Slug + " — " + k.Desc
	}
	a, b := defaultKind, defaultKind
	if len(vocab) > 0 {
		a = vocab[0].Slug
	}
	if len(vocab) > 1 {
		b = vocab[1].Slug
	}
	return "- kind: EXACTLY ONE of the following, describing the shape of the " +
		"article rather than its subject. Take the first that fits:\n" +
		strings.Join(lines, "\n") + "\n" +
		"  This is not the topic. Two articles about the same football club can " +
		`be "` + a + `" and "` + b + `" — same subject, and the reader may want one and ` +
		"not the other."
}

// PromptBlock is kinds.prompt_block: the built-in vocabulary.
func PromptBlock() string { return PromptBlockFrom(Kinds) }

// defaultKindsText is prompt_overrides._default_kinds.
func defaultKindsText() string {
	lines := make([]string, len(Kinds))
	for i, k := range Kinds {
		lines[i] = k.Slug + " — " + k.Desc
	}
	return strings.Join(lines, "\n")
}

// LoadOverrides is prompt_overrides.load: every slot, the stored text (stripped) or its default.
func LoadOverrides(ctx context.Context, getSetting func(ctx context.Context, key, def string) (string, error)) (Overrides, error) {
	defaults := map[string]string{
		"scoring_rules": DefaultScoringRules, "kinds": defaultKindsText(),
		"tag_range": "4-8", "profile_framing": DefaultProfileFraming,
	}
	out := Overrides{}
	for slot, def := range defaults {
		stored, err := getSetting(ctx, "prompt_"+slot, "")
		if err != nil {
			return nil, err
		}
		if s := strings.TrimSpace(stored); s != "" {
			out[slot] = s
		} else {
			out[slot] = def
		}
	}
	return out, nil
}
