package pipeline

import (
	"context"
	"fmt"
	"strings"

	"github.com/sxntixgo/news/worker-go/internal/affinity"
	"github.com/sxntixgo/news/worker-go/internal/prompts"
)

// RegeneratePreferences is regenerate_preferences: rebuild each voter's profile from their
// own votes. Returns how many profiles were written.
func (r *Runner) RegeneratePreferences(ctx context.Context) (int, error) {
	return r.regenerate(ctx, 0)
}

// RegenerateFor rebuilds one reader's profile (the profile page's Regenerate button).
func (r *Runner) RegenerateFor(ctx context.Context, userID int) (bool, error) {
	n, err := r.regenerate(ctx, userID)
	return n > 0, err
}

func (r *Runner) regenerate(ctx context.Context, only int) (int, error) {
	if only != 0 {
		ok, err := r.regenerateOne(ctx, only)
		if ok {
			return 1, err
		}
		return 0, err
	}
	rows, err := r.DB.Pool().Query(ctx, "SELECT DISTINCT user_id FROM votes ORDER BY user_id")
	if err != nil {
		return 0, err
	}
	var ids []int
	for rows.Next() {
		var id int
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return 0, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	written := 0
	for _, uid := range ids {
		ok, err := r.regenerateOne(ctx, uid)
		if err != nil {
			return written, err
		}
		if ok {
			written++
		}
	}
	return written, nil
}

func (r *Runner) regenerateOne(ctx context.Context, uid int) (bool, error) {
	pool := r.DB.Pool()
	rows, err := pool.Query(ctx, `SELECT value, COALESCE(title_snapshot, ''), COALESCE(summary_snapshot, '')
		FROM votes WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200`, uid)
	if err != nil {
		return false, err
	}
	var liked, disliked []string
	for rows.Next() {
		var v int
		var title, summary string
		if err := rows.Scan(&v, &title, &summary); err != nil {
			rows.Close()
			return false, err
		}
		switch v {
		case 1:
			liked = append(liked, title+": "+summary)
		case -1:
			disliked = append(disliked, title+": "+summary)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return false, err
	}
	if len(liked) == 0 && len(disliked) == 0 {
		r.Log.Info(fmt.Sprintf("User %d has no votes yet — skipping preference regeneration", uid))
		return false, nil
	}
	srows, err := pool.Query(ctx, "SELECT topic, stance FROM user_topic_prefs WHERE user_id = $1", uid)
	if err != nil {
		return false, err
	}
	var boosted, hidden []string
	for srows.Next() {
		var topic, stance string
		if err := srows.Scan(&topic, &stance); err != nil {
			srows.Close()
			return false, err
		}
		switch stance {
		case "more":
			boosted = append(boosted, topic)
		case "hide":
			hidden = append(hidden, topic)
		}
	}
	srows.Close()
	if err := srows.Err(); err != nil {
		return false, err
	}
	evidence, err := affinity.EvidenceBlock(ctx, pool, uid)
	if err != nil {
		return false, err
	}
	overrides, err := prompts.LoadOverrides(ctx, r.DB.GetSetting)
	if err != nil {
		return false, err
	}
	profile, _, ok := r.LLM.Generate(ctx, prompts.Profile(liked, disliked, boosted, hidden, evidence, overrides),
		r.ModelFor(ctx, "profile"), false, r.BaseURL(ctx), "")
	if !ok {
		r.Log.Error(fmt.Sprintf("Preference regeneration failed for user %d — LLM returned None", uid))
		return false, nil
	}
	if _, err := pool.Exec(ctx, `INSERT INTO preferences (user_id, profile_text, updated_at) VALUES ($1, $2, now())
		ON CONFLICT (user_id) DO UPDATE SET profile_text = EXCLUDED.profile_text, updated_at = EXCLUDED.updated_at`,
		uid, strings.TrimSpace(profile)); err != nil {
		return false, err
	}
	r.Log.Info(fmt.Sprintf("Preference profile updated for user %d (%d chars)", uid, len([]rune(profile))))
	return true, nil
}
