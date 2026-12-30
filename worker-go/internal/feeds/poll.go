package feeds

// The per-feed cycle: conditional GET, parse, write. The failure rules match
// feeds.py _poll_feed to the letter — a 304 is success with nothing to
// insert, an HTTP error or an unparseable body ("bozo with no entries" in
// feedparser terms) is a failure, and so is anything that goes wrong on the way.

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/mmcdole/gofeed"
	"github.com/sxntixgo/news/worker-go/internal/netguard"
)

// userAgent is the one feeds.py sends; publishers whitelist it.
const userAgent = "rss-reader/1.0"

// pollFeed polls one feed and records success or failure, mirroring _poll_feed's
// single try/except: any error inside ends in recordFailure, never in a raised
// exception — unless even that write fails, which aborts the cycle.
func pollFeed(ctx context.Context, pool *pgxpool.Pool, log *slog.Logger, f feed) error {
	if err := fetchAndWrite(ctx, pool, log, f); err != nil {
		log.Warn("feed failed", "url", f.url, "err", err)
		return recordFailure(ctx, pool, log, f.id, err.Error())
	}
	return nil
}

// fetchAndWrite does everything between the GET and the commit; a non-nil
// return is the failure message _poll_feed would have logged.
// fetchClient fetches feeds: public addresses only (a reader, not only an admin, adds feeds).
var fetchClient = netguard.Client(60 * time.Second)

func fetchAndWrite(ctx context.Context, pool *pgxpool.Pool, log *slog.Logger, f feed) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, f.url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", userAgent)
	if f.etag != nil {
		req.Header.Set("If-None-Match", *f.etag)
	}
	if f.modified != nil {
		req.Header.Set("If-Modified-Since", *f.modified)
	}

	resp, err := fetchClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return err
	}

	switch {
	case resp.StatusCode == http.StatusNotModified:
		log.Info("304 not modified", "url", f.url)
		err = markUnchanged(ctx, pool, f.id)
	case resp.StatusCode >= 400:
		return fmt.Errorf("HTTP %d from %s", resp.StatusCode, f.url)
	default:
		parsed, parseErr := gofeed.NewParser().ParseString(string(body))
		if parseErr != nil { // feedparser's "bozo with no entries"
			return fmt.Errorf("parse error: %w", parseErr)
		}
		err = writeSuccess(ctx, pool, log, f, parsed, resp)
	}
	return err
}
