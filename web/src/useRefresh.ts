import { useCallback, useState } from 'react';
import { api } from './api/client';

/**
 * Asks the server for new articles. POST /poll answers at once and works in the background, so
 * this watches /status until `last_pipeline_run_at` moves, for five minutes at most.
 */
export function useRefresh(onDone: () => void, onFailed: () => void) {
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const before = (await api.status()).last_pipeline_run_at;
      await api.poll();
      const deadline = Date.now() + 5 * 60 * 1000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 3000));
        const now = (await api.status()).last_pipeline_run_at;
        if (now && now !== before) {
          onDone();
          break;
        }
      }
    } catch {
      onFailed();
    } finally {
      setRefreshing(false);
    }
  }, [onDone, onFailed]);
  return { refreshing, refresh };
}
