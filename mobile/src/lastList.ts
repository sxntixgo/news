import { File, Paths } from 'expo-file-system';

import type { Article, Me } from '@shared/api';

/** What was on screen when the server last answered, for the times it does not. */
interface Last {
  me: Me;
  articles: Article[];
  /** When the articles arrived, in milliseconds. */
  at: number;
}

// The system may empty this folder when the phone is full, and leaves it out of backups.
const file = () => new File(Paths.cache, 'last-list.json');

export function readLast(): Last | null {
  try {
    return JSON.parse(file().textSync()) as Last;
  } catch {
    return null; // nothing kept yet, or half written
  }
}

/** Nothing here may stop the list: a full disk only means there is no copy. */
export async function keepLast(change: Partial<Last>): Promise<void> {
  try {
    await file().write(JSON.stringify({ articles: [], at: 0, ...readLast(), ...change }));
  } catch { /* no copy, then */ }
}

/** Another person may sign in next. */
export function forgetLast(): void {
  try { file().delete(); } catch { /* there was none */ }
}
