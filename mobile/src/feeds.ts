import type { FolderWithCount, ManagedFeed } from '@shared/api';

/**
 * The pure decisions of the Manage-feeds screen: what a typed threshold or
 * tags field means, and how feeds are grouped for display. On the web a
 * number input and a `<select>` enforced these; on the phone nothing does
 * until after submit, so the rules live here where they can be tested.
 */

/** Result of parsing the per-feed score-threshold field. */
export type ThresholdInput = { ok: true; value: number | null } | { ok: false };

/**
 * Blank means "use the global threshold" (null); a plain number 0–1 is taken
 * as-is; anything else — text, NaN, Infinity, out-of-range — is rejected so a
 * typo cannot store a threshold that hides or shows everything.
 */
export function parseThreshold(raw: string): ThresholdInput {
  const trimmed = raw.trim();
  if (trimmed === '') return { ok: true, value: null };
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0 || n > 1) return { ok: false };
  return { ok: true, value: n };
}

/** Comma-separated tags → trimmed entries; blank segments are not tags. */
export function parseTags(raw: string): string[] {
  return raw.split(',').map((t) => t.trim()).filter((t) => t !== '');
}

/** One display group: a folder (id, name), or unfiled (null, ''). */
export interface FeedGroup {
  id: number | null;
  name: string;
  feeds: ManagedFeed[];
}

/**
 * Feeds filed under their folder for display: folders in name order — empty
 * ones included, an empty folder still exists — then the unfiled group last,
 * only if there are unfiled feeds. A feed pointing at a folder the list does
 * not know is shown as unfiled rather than vanishing. Input lists are not
 * mutated: React state must not change under a render.
 */
export function groupFeedsByFolder(
  feeds: ManagedFeed[],
  folders: FolderWithCount[],
): FeedGroup[] {
  const sorted = [...folders].sort((a, b) => a.name.localeCompare(b.name));
  const groups: FeedGroup[] = sorted.map((d) => ({ id: d.id, name: d.name, feeds: [] }));
  const byId = new Map(groups.map((g) => [g.id, g]));
  const unfiled: ManagedFeed[] = [];
  for (const f of feeds) {
    const group = f.folder_id === null ? undefined : byId.get(f.folder_id);
    (group ? group.feeds : unfiled).push(f);
  }
  if (unfiled.length > 0) groups.push({ id: null, name: '', feeds: unfiled });
  return groups;
}
