import type { FeedList } from '@shared/api';

/** Which list is being read. An empty one is "All feeds". */
export interface Filter {
  feed?: number;
  /** A folder, read as one list. Never together with `feed`. */
  folder?: number;
  saved?: boolean;
  hidden?: boolean;
  /** The articles marked read (dismissed): one by one, or with Mark all read. */
  dismissed?: boolean;
  topic?: string;
}

export function filterTitle(f: Filter, feeds: FeedList | null): string {
  if (f.saved) return 'Saved';
  const feed = f.feed === undefined ? undefined : (feeds?.feeds.find((x) => x.id === f.feed)?.title ?? 'Feed');
  if (f.dismissed) return feed ? `Read in ${feed}` : 'Read';
  if (f.hidden) return feed ? `Hidden in ${feed}` : 'Hidden';
  if (feed) return feed;
  if (f.folder !== undefined) return feeds?.folders.find((d) => d.id === f.folder)?.name ?? 'Folder';
  return 'All feeds';
}

/** The number beside the title: what the sidebar shows for the same list. */
export function filterCount(f: Filter, feeds: FeedList | null): number | undefined {
  if (!feeds || f.topic) return undefined;
  if (f.saved) return feeds.saved;
  const one = f.feed === undefined ? undefined : feeds.feeds.find((x) => x.id === f.feed);
  if (f.dismissed) return one ? one.read : feeds.read;
  if (f.hidden) return one ? one.hidden : feeds.hidden;
  if (f.feed !== undefined) return one?.unread;
  if (f.folder !== undefined) return feeds.feeds.filter((x) => x.folder_id === f.folder).reduce((n, x) => n + x.unread, 0);
  return feeds.unread;
}
