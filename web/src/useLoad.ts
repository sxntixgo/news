import { useCallback, useEffect, useRef, useState } from 'react';

/** Loads once on mount. `failed` is separate from "still loading", so a panel can offer to try again. */
export function useLoad<T>(fetcher: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(fetcher);
  useEffect(() => { latest.current = fetcher; });
  const reload = useCallback(async () => {
    try {
      setData(await latest.current());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  return { data, setData, failed, reload };
}
