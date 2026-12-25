import { useCallback, useEffect, useRef, useState } from 'react';

import { describeError } from '../errors';

/** Loads something once, and again on `reload`. Data that is there stays while a later load fails. */
export function useLoad<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(load);
  latest.current = load;
  const alive = useRef(true);
  const reload = useCallback(async () => {
    setError(null);
    try {
      const next = await latest.current();
      if (alive.current) setData(next);
    } catch (e: unknown) {
      if (alive.current) setError(describeError(e));
    }
  }, []);
  useEffect(() => {
    alive.current = true;
    void reload();
    return () => { alive.current = false; };
  }, [reload]);
  return { data, setData, error, reload };
}
