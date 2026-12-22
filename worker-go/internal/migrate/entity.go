package migrate

import (
	"context"
	"fmt"
	"html"

	"github.com/jackc/pgx/v5"
)

// decodeTitleEntities is the Go port of b3f1c07d4a52's data step: titles stored
// with double-encoded entities ("Ben &amp;amp; Jerry&apos;s") get one layer
// peeled off. Alembic does it in Python because html.unescape has no SQL
// equivalent — and that is the whole reason this revision is code, not DDL.
//
// Same selection and rule as the Python: every selected title is unescaped, and
// only rows that change are written. Go's html.UnescapeString and Python's
// html.unescape agreed on 28 edge cases (named, numeric, missing semicolons,
// double-encoded, C1 remapping); two tables, so an agreement, not a guarantee.
func decodeTitleEntities(ctx context.Context, tx pgx.Tx) error {
	rows, err := tx.Query(ctx, `
		SELECT id, title, clean_title FROM articles
		WHERE title LIKE '%&%;%' OR clean_title LIKE '%&%;%'`)
	if err != nil {
		return fmt.Errorf("select entity titles: %w", err)
	}
	defer rows.Close()

	// Collected before updating: the SELECT's cursor holds this connection, and
	// an UPDATE per row would need it too. Python buffered with fetchall() for
	// the same reason.
	type rewrite struct {
		id         int64
		title      string
		cleanTitle *string
	}
	var pending []rewrite
	for rows.Next() {
		var r rewrite
		if err := rows.Scan(&r.id, &r.title, &r.cleanTitle); err != nil {
			return fmt.Errorf("scan article %d: %w", r.id, err)
		}
		newTitle := html.UnescapeString(r.title)
		newClean := r.cleanTitle // nil stays nil, as in the Python
		if newClean != nil {
			decoded := html.UnescapeString(*newClean)
			newClean = &decoded
		}
		// Unchanged rows are skipped, as in the Python — no write churn on rows
		// that merely contain a legitimate "&".
		if newTitle == r.title && (newClean == nil || *newClean == *r.cleanTitle) {
			continue
		}
		pending = append(pending, rewrite{id: r.id, title: newTitle, cleanTitle: newClean})
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("read entity titles: %w", err)
	}
	rows.Close()

	for _, r := range pending {
		if _, err := tx.Exec(ctx, `UPDATE articles SET title = $1, clean_title = $2 WHERE id = $3`,
			r.title, r.cleanTitle, r.id); err != nil {
			return fmt.Errorf("update article %d: %w", r.id, err)
		}
	}
	return nil
}
