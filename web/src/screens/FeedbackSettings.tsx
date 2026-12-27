import { useEffect, useRef } from 'react';
import type { FeedbackSettings as View } from '@shared/api';
import { api } from '../api/client';
import { feedbackSettingsScreen } from '../daylight/feedback-settings.js';

const viewOf = (s: View) => ({ ...s, locked: s.available ? undefined : s.unavailable_reason });

/** Settings, Feedback: the todo app's address, its key (write-only) and the switch the server obeys. */
export function FeedbackSettings({ onChanged }: { onChanged?: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const changed = useRef(onChanged);
  changed.current = onChanged;
  useEffect(() => feedbackSettingsScreen(root.current!, {
    sub: "What people send with the Feedback button becomes a task in the key owner's todo list named below, with their screenshots.",
    load: async () => viewOf(await api.feedbackSettings()),
    save: async (patch) => {
      const view = viewOf(await api.saveFeedbackSettings(patch));
      changed.current?.();
      return view;
    },
  }), []);
  return <div ref={root} />;
}
