import type { FeedList, ListQuery } from '@shared/api';

/**
 * Which list the reader is reading — the drawer's selection, shaped like the
 * web's four mutually exclusive states (feed / folder / saved / hidden) with
 * "All feeds" as the resting place.
 *
 * The tags are what make an illegal combination unrepresentable: there is no
 * `{saved: true, feed: 3}` to send by accident. `hidden` alone carries an
 * optional feed because a hidden feed row inside the Hidden list narrows that
 * pile rather than leaving it (`onHiddenFeed` on the web).
 */
export type BaseSelection =
  | { kind: 'all' }
  | { kind: 'saved' }
  | { kind: 'hidden'; feed?: number }
  /** What was marked read (dismissed), one by one or with Mark all read: the web's Read. */
  | { kind: 'read'; feed?: number }
  | { kind: 'feed'; id: number }
  | { kind: 'folder'; id: number };

/**
 * A selection plus the topic layered on top of it. The web keeps `topic` as a
 * separate piece of state that filters *within* whatever list is open and only
 * dies when the drawer picks something new (`choose()` clears it) — so it
 * lives beside the base here too, not as another kind.
 */
export interface Selection {
  base: BaseSelection;
  topic?: string;
}

/** The web's `all` selection spelled out, for callers that have no drawer. */
export const ALL_FEEDS: Selection = { base: { kind: 'all' } };

/**
 * Translate a selection into the query `GET /api/v1/articles` expects, merged
 * with whatever paging/sort keys the caller already has.
 *
 * Keys are only added when defined so an `{ sort: undefined }` never reaches
 * the query string as `sort=undefined`, and the topic rides along with the
 * list it filters, exactly like the web's loadPage does.
 */
export function selectionQuery(
  sel: Selection,
  rest: Record<string, string | number | boolean | undefined>,
): ListQuery {
  const q: Record<string, string | number | boolean> = {};
  switch (sel.base.kind) {
    case 'saved':
      q.saved = true;
      break;
    case 'hidden':
      q.hidden = true;
      if (sel.base.feed !== undefined) q.feed = sel.base.feed;
      break;
    case 'read':
      q.dismissed = true;
      if (sel.base.feed !== undefined) q.feed = sel.base.feed;
      break;
    case 'feed':
      q.feed = sel.base.id;
      break;
    case 'folder':
      q.folder = sel.base.id;
      break;
    case 'all':
      break;
  }
  if (sel.topic !== undefined) q.topic = sel.topic;
  for (const [key, value] of Object.entries(rest)) {
    if (value !== undefined) q[key] = value;
  }
  return q as ListQuery;
}

/** What the drawer's own counts cost nothing to sum. */
export function folderUnread(feeds: { unread: number }[]): number {
  return feeds.reduce((n, f) => n + f.unread, 0);
}

/** A feed needs an id, a folder pointer and an unread count to be groupable. */
export interface GroupableFeed {
  id: number;
  folder_id: number | null;
  unread: number;
}

/**
 * Feeds bucketed under each folder — in the folders' own (alphabetical) order,
 * empty ones kept ("one made a moment ago has to show before anything is filed
 * in it") — plus the feeds filed nowhere. A feed pointing at a folder that is
 * not in the list counts as unfiled rather than vanishing.
 */
export function groupByFolder<F extends GroupableFeed>(
  folders: readonly { id: number }[],
  feeds: readonly F[],
): { byFolder: Map<number, F[]>; unfiled: F[] } {
  const byFolder = new Map<number, F[]>();
  for (const d of folders) byFolder.set(d.id, []);
  const unfiled: F[] = [];
  for (const f of feeds) {
    const bucket = f.folder_id === null ? undefined : byFolder.get(f.folder_id);
    if (bucket) bucket.push(f);
    else unfiled.push(f);
  }
  return { byFolder, unfiled };
}

/** A tiny record of what the title needs — keeps this testable without a FeedList. */
export interface TitleSource {
  feeds: { id: number; title: string }[];
  folders: { id: number; name: string }[];
}

/**
 * What the compact header calls the current list — the same precedence the
 * sidebar highlights, spelled out for a reader who has not opened it: Saved,
 * then Hidden (a feed inside Hidden does not rename the pile), then the feed,
 * then the folder, then All feeds. A topic filter never renames the list; on
 * the web it is shown as its own removable chip, and so here.
 */
export function headerTitle(sel: Selection, source: TitleSource | null): string {
  const base = sel.base;
  switch (base.kind) {
    case 'saved':
      return 'Saved';
    case 'hidden':
      return 'Hidden';
    case 'read':
      return 'Read';
    case 'feed':
      return source?.feeds.find((f) => f.id === base.id)?.title ?? 'Feed';
    case 'folder':
      return source?.folders.find((d) => d.id === base.id)?.name ?? 'Folder';
    case 'all':
      return 'All feeds';
  }
}

/**
 * The collapsed drawer groups, persisted under the web's `sidebar-collapsed`
 * key: a JSON array of group keys ('all' | 'hidden' | `folder-${id}` |
 * 'unfiled'). Parsing is total — anything unparseable means nothing is
 * collapsed, never a crash on first paint.
 */
export const COLLAPSED_KEY = 'sidebar-collapsed';

export function parseCollapsed(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function encodeCollapsed(keys: readonly string[]): string {
  return JSON.stringify(keys);
}

/** Add or remove one key — the toggle a caret performs, returned as a new set. */
export function toggleCollapsed(keys: readonly string[], key: string): Set<string> {
  const next = new Set(keys);
  if (!next.delete(key)) next.add(key);
  return next;
}

/** How many articles the open list holds, for its title. A topic is not counted by the server. */
export function selectionCount(sel: Selection, list: FeedList | null): number | null {
  if (!list || sel.topic !== undefined) return null;
  const base = sel.base;
  const feed = (id: number) => list.feeds.find((f) => f.id === id);
  switch (base.kind) {
    case 'saved':
      return list.saved;
    case 'hidden':
      return base.feed === undefined ? list.hidden : (feed(base.feed)?.hidden ?? null);
    case 'read':
      return (base.feed === undefined ? list.read : feed(base.feed)?.read) ?? null;
    case 'feed':
      return feed(base.id)?.unread ?? null;
    case 'folder':
      return folderUnread(list.feeds.filter((f) => f.folder_id === base.id));
    case 'all':
      return list.unread;
  }
}
