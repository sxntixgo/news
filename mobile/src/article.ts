import type { Article } from '@shared/api';

/**
 * How old a story is, short: "2h", "3d". The same as `web/src/relativeTime.ts`; a metro bundle
 * cannot import from `web/`. A date in the future, which feeds do send, reads as "now".
 */
export function relativeTime(iso: string | null): string {
  if (!iso) return '';
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '';
  const minutes = Math.max(0, (Date.now() - then) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${Math.floor(minutes)}m`;
  const hours = minutes / 60;
  if (hours < 24) return `${Math.floor(hours)}h`;
  const days = hours / 24;
  if (days < 7) return `${Math.floor(days)}d`;
  if (days < 35) return `${Math.floor(days / 7)}w`;
  return `${Math.floor(days / 30)}mo`;
}

/** The score, said as what it is: how well the story fits the reader. */
export const matchOf = (a: Pick<Article, 'score'>): string | null => (a.score === null ? null : `${Math.round(a.score * 100)} match`);

/** Which paper, how old, and how many other feeds carried it. */
export function factsOf(a: Pick<Article, 'published_at' | 'duplicate_count'>, feedName: string | undefined): string {
  const others = a.duplicate_count;
  return [feedName, relativeTime(a.published_at), others > 0 && `${others} other ${others === 1 ? 'feed' : 'feeds'}`].filter(Boolean).join(', ');
}

export const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
