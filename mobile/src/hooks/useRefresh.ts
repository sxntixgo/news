import { useCallback, useEffect, useRef, useState } from 'react';

import type { BetterNewsClient } from '@shared/api';

const EVERY_MS = 3000;
const AT_MOST_MS = 5 * 60 * 1000;

/**
 * Asks the server for new articles. POST /poll answers at once and works in the background, so this
 * watches /status until `last_pipeline_run_at` moves. It stops when the screen goes, or it would go
 * on asking with a session that was signed out.
 */
export function useRefresh(client: BetterNewsClient, onDone: () => void, onFailed: (e: unknown) => void) {
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const before = (await client.status()).last_pipeline_run_at;
      await client.poll();
      const deadline = Date.now() + AT_MOST_MS;
      while (alive.current && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, EVERY_MS));
        if (!alive.current) return;
        const now = (await client.status()).last_pipeline_run_at;
        if (now && now !== before) {
          onDone();
          break;
        }
      }
    } catch (e: unknown) {
      if (alive.current) onFailed(e);
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }, [client, onDone, onFailed]);
  return { refreshing, refresh };
}
