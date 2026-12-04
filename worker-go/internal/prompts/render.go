// Package prompts is app/prompts.py, app/kinds.py and the read side of app/prompt_overrides.py.
// The template text comes from templates_gen.go (generated from the Python source); this file
// ports the interpolation rules, which are where a silent difference would hide.
package prompts

import (
	"sort"
	"strconv"
	"strings"
)

// Overrides are the editable slots (prompt_overrides.load): scoring_rules, kinds, tag_range,
// profile_framing. A missing or empty slot means the built-in default.
type Overrides map[string]string

// Item is one article in a batch scoring prompt.
type Item struct {
	ID             int
	Title, Snippet string
}

const noProfile = "No preference profile yet — score neutrally at 0.5."

// render fills {name} placeholders in one pass, so text inside a value is never re-scanned.
func render(name string, vars map[string]string) string {
	pairs := make([]string, 0, 2*len(vars))
	for k, v := range vars {
		pairs = append(pairs, "{"+k+"}", v)
	}
	return strings.NewReplacer(pairs...).Replace(templates[name])
}

// runes is Python's s[:n]: characters, not bytes.
func runes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}

func vocabBlock(vocab []string) string {
	v := append([]string(nil), vocab...)
	sort.Strings(v) // byte order of UTF-8 = Python's code-point order
	if len(v) > 20 {
		v = v[:20]
	}
	if s := strings.Join(v, ", "); s != "" {
		return s
	}
	return "(none yet)"
}

func profileSection(p string) string {
	if s := strings.TrimSpace(p); s != "" {
		return s
	}
	return noProfile
}

// blocks is _blocks: (scoring rules, kind block, tag range), the reader's or the defaults.
func blocks(o Overrides) (string, string, string) {
	rules := o["scoring_rules"]
	if rules == "" {
		rules = DefaultScoringRules
	}
	kindBlock := PromptBlock()
	if k := o["kinds"]; k != "" {
		kindBlock = PromptBlockFrom(ParseKinds(k))
	}
	tagRange := o["tag_range"]
	if tagRange == "" {
		tagRange = "4-8"
	}
	return rules, kindBlock, tagRange
}

// Scoring is scoring_prompt.
func Scoring(profile, title, snippet string, vocab []string, o Overrides) string {
	rules, kindBlock, tagRange := blocks(o)
	return render("scoring_prompt", map[string]string{
		"profile_section": profileSection(profile), "title": title, "safe_snippet": runes(snippet, 2000),
		"rules": rules, "tag_range": tagRange, "kind_block": kindBlock, "vocab_block": vocabBlock(vocab),
	})
}

// BatchScoring is batch_scoring_prompt.
func BatchScoring(profile string, items []Item, vocab []string, o Overrides) string {
	blocksOut, ids := make([]string, 0, len(items)), make([]string, 0, len(items))
	for _, it := range items {
		id := strconv.Itoa(it.ID)
		blocksOut = append(blocksOut, `<article id="`+id+`">`+"\nTitle: "+it.Title+"\n"+runes(it.Snippet, 1200)+"\n</article>")
		ids = append(ids, id)
	}
	rules, kindBlock, tagRange := blocks(o)
	return render("batch_scoring_prompt", map[string]string{
		"profile_section": profileSection(profile), "articles_block": strings.Join(blocksOut, "\n"),
		"ids": strings.Join(ids, ", "), "rules": rules, "tag_range": tagRange, "kind_block": kindBlock,
		"vocab_block": vocabBlock(vocab),
	})
}

// Summarization is summarization_prompt.
func Summarization(fullText string) string {
	return render("summarization_prompt", map[string]string{"content": runes(fullText, 4000)})
}

// SummarizationWithTitle is summarization_with_title_prompt.
func SummarizationWithTitle(fullText, title string) string {
	return render("summarization_with_title_prompt", map[string]string{"content": runes(fullText, 4000), "title": title})
}

// Aside is aside_prompt: at most 60 paragraphs, each cut at 400 characters.
func Aside(paragraphs []string) string {
	if len(paragraphs) > 60 {
		paragraphs = paragraphs[:60]
	}
	lines := make([]string, len(paragraphs))
	for i, p := range paragraphs {
		lines[i] = "[" + strconv.Itoa(i) + "] " + runes(p, 400)
	}
	return render("aside_prompt", map[string]string{"numbered": strings.Join(lines, "\n")})
}

// TranscriptSummarization is transcript_summarization_prompt.
func TranscriptSummarization(transcript, title string) string {
	return render("transcript_summarization_prompt", map[string]string{"content": runes(transcript, 8000), "title": title})
}

// Profile is profile_prompt.
func Profile(liked, disliked, boosted, hidden []string, evidence string, o Overrides) string {
	list := func(items []string) string {
		if len(items) > 100 {
			items = items[:100]
		}
		lines := make([]string, len(items))
		for i, it := range items {
			lines[i] = "- " + it
		}
		if s := strings.Join(lines, "\n"); s != "" {
			return s
		}
		return "None yet."
	}
	stance := ""
	if len(boosted) > 0 || len(hidden) > 0 {
		stance = "\n\nTOPICS THE READER CHOSE EXPLICITLY:\n"
		if len(boosted) > 0 {
			b := append([]string(nil), boosted...)
			sort.Strings(b)
			stance += "- Wants more of: " + strings.Join(b, ", ") + "\n"
		}
		if len(hidden) > 0 {
			h := append([]string(nil), hidden...)
			sort.Strings(h)
			stance += "- Asked to hide: " + strings.Join(h, ", ") + "\n"
		}
	}
	framing := o["profile_framing"]
	if framing == "" {
		framing = DefaultProfileFraming
	}
	return render("profile_prompt", map[string]string{
		"liked_block": list(liked), "disliked_block": list(disliked), "stance_block": stance,
		"evidence": evidence, "framing": framing,
	})
}
