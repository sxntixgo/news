import { useCallback, useEffect, useMemo, useState } from 'react';
import { feedbackOverHttp, openFeedback } from './daylight/feedback';

/**
 * The Feedback button's state: whether the server has it on (Settings, Feedback), a function that
 * opens the kit's dialog, and `recheck` for after an admin changes the settings. What is sent goes
 * to the todo app's Feedback list. The session cookie is SameSite=Strict, which is news' CSRF
 * guard: no header to add.
 */
export function useFeedback(): { enabled: boolean; open: () => void; recheck: () => void } {
  const api = useMemo(() => feedbackOverHttp('/api/v1/feedback'), []);
  const [enabled, setEnabled] = useState(false);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let live = true;
    void api.enabled().then((on) => { if (live) setEnabled(on); }, () => {});
    return () => { live = false; };
  }, [api, asked]);
  const recheck = useCallback(() => setAsked((n) => n + 1), []);
  return { enabled, open: () => void openFeedback({ send: api.send }), recheck };
}
