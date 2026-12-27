import { useEffect, useMemo, useState } from 'react';
import { feedbackOverHttp, openFeedback } from './daylight/feedback';

/**
 * The Feedback button's state: whether the server has it set up (FEEDBACK_URL and FEEDBACK_KEY),
 * and a function that opens the kit's dialog. What is sent goes to the todo app's Feedback list.
 * The session cookie is SameSite=Strict, which is news' CSRF guard: no header to add.
 */
export function useFeedback(): { enabled: boolean; open: () => void } {
  const api = useMemo(() => feedbackOverHttp('/api/v1/feedback'), []);
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let live = true;
    void api.enabled().then((on) => { if (live) setEnabled(on); }, () => {});
    return () => { live = false; };
  }, [api]);
  return { enabled, open: () => void openFeedback({ send: api.send }) };
}
