/**
 * The pure half of "what list am I looking at": the selection → query mapping,
 * the header's title, the unread-count display rule, folder grouping and the
 * collapsed-groups persistence.
 */
import {
  ALL_FEEDS,
  COLLAPSED_KEY,
  encodeCollapsed,
  groupByFolder,
  headerTitle,
  parseCollapsed,
  selectionCount,
  selectionQuery,
  toggleCollapsed,
  type Selection,
} from './listFilter';
import type { FeedList } from '@shared/api';

const FEED = {
  id: 3,
  name: 'Kicker',
  url: 'https://kicker.example/feed',
  folder_id: 7,
  unread: 4,
  hidden: false,
};
const FOLDER = { id: 7, name: 'Sports' };
const SOURCES = {
  feeds: [{ id: 3, title: 'Kicker' }],
  folders: [{ id: 7, name: 'Sports' }],
};

describe('selectionQuery — the query for what is selected', () => {
  it('asks for nothing extra on All feeds', () => {
    expect(selectionQuery(ALL_FEEDS, {})).toEqual({});
  });

  it('asks for the plain list of a feed by id', () => {
    const sel: Selection = { base: { kind: 'feed', id: 3 } };
    expect(selectionQuery(sel, {})).toEqual({ feed: 3 });
  });

  it('asks for every article in a folder by id', () => {
    const sel: Selection = { base: { kind: 'folder', id: 7 } };
    expect(selectionQuery(sel, {})).toEqual({ folder: 7 });
  });

  it('asks for saved only when nothing narrower is selected', () => {
    expect(selectionQuery({ base: { kind: 'saved' } }, {})).toEqual({ saved: true });
  });

  it('asks for the hidden pile on its own, not a feed within it', () => {
    expect(selectionQuery({ base: { kind: 'hidden' } }, {})).toEqual({ hidden: true });
  });

  it('narrows the hidden pile to one hidden feed without losing the pile', () => {
    const sel: Selection = { base: { kind: 'hidden', feed: 3 } };
    expect(selectionQuery(sel, {})).toEqual({ hidden: true, feed: 3 });
  });

  it('layers a topic on top of whichever list is open', () => {
    expect(selectionQuery({ base: { kind: 'saved' }, topic: 'engines' }, {})).toEqual({
      saved: true,
      topic: 'engines',
    });
    expect(selectionQuery({ base: { kind: 'all' }, topic: 'bots' }, {})).toEqual({
      topic: 'bots',
    });
  });

  it('asks for the dismissed articles in Read, and only there', () => {
    expect(selectionQuery({ base: { kind: 'read' } }, {})).toEqual({ dismissed: true });
    const sels: Selection[] = [
      ALL_FEEDS,
      { base: { kind: 'feed', id: 3 } },
      { base: { kind: 'saved' } },
      { base: { kind: 'hidden' } },
    ];
    for (const sel of sels) expect(selectionQuery(sel, {}).dismissed).toBeUndefined();
  });

  it('carries sort and the page window through to the query', () => {
    expect(
      selectionQuery(ALL_FEEDS, { sort: 'score', offset: 30, limit: 30, unused: undefined }),
    ).toEqual({ sort: 'score', offset: 30, limit: 30 });
  });

  it('is the exact shape the contract client builds from ListQuery', () => {
    // The `client.articles()` builder in shared/api.ts is the gatekeeper of
    // what the server accepts; nothing outside ListQuery may leak in.
    const q = selectionQuery({ base: { kind: 'hidden', feed: 3 } }, { offset: 0 });
    expect(Object.keys(q).sort()).toEqual(['feed', 'hidden', 'offset']);
  });
});

describe('headerTitle — what the compact header calls the list', () => {
  it('follows the web precedence: saved, hidden, feed, folder, all', () => {
    expect(headerTitle({ base: { kind: 'saved' } }, SOURCES)).toBe('Saved');
    expect(headerTitle({ base: { kind: 'hidden', feed: 3 } }, SOURCES)).toBe('Hidden');
    expect(headerTitle({ base: { kind: 'feed', id: 3 } }, SOURCES)).toBe('Kicker');
    expect(headerTitle({ base: { kind: 'folder', id: 7 } }, SOURCES)).toBe('Sports');
    expect(headerTitle(ALL_FEEDS, SOURCES)).toBe('All feeds');
  });

  it('falls back to a generic word before the sources have loaded', () => {
    expect(headerTitle({ base: { kind: 'feed', id: 3 } }, null)).toBe('Feed');
    expect(headerTitle({ base: { kind: 'folder', id: 7 } }, undefined as never)).toBe('Folder');
  });

  it('a topic filters the list without renaming it', () => {
    expect(headerTitle({ base: { kind: 'saved' }, topic: 'engines' }, SOURCES)).toBe(
      'Saved',
    );
  });
});

describe('groupByFolder — the drawer’s feed lists', () => {
  const feeds = [
    { ...FEED },
    { id: 4, folder_id: 7, unread: 3 },
    { id: 5, folder_id: null, unread: 0 },
  ];

  it('buckets feeds under their folder and keeps the rest as unfiled', () => {
    const g = groupByFolder([FOLDER], feeds);
    expect(g.byFolder.get(7)?.map((f) => f.id)).toEqual([3, 4]);
    expect(g.unfiled.map((f) => f.id)).toEqual([5]);
  });

  it('keeps an empty folder — one made a moment ago shows before anything is filed', () => {
    const g = groupByFolder([{ id: 9 }], feeds);
    expect(g.byFolder.get(9)).toEqual([]);
  });

  it('a feed pointing at an unknown folder reads as unfiled, not vanished', () => {
    const g = groupByFolder([], [{ ...FEED }]);
    expect(g.unfiled.map((f) => f.id)).toEqual([3]);
  });
});

describe('collapsed groups — the sidebar-collapsed storage', () => {
  it('reads the web key verbatim', () => {
    expect(COLLAPSED_KEY).toBe('sidebar-collapsed');
  });

  it('parses a JSON array of keys and keeps only strings', () => {
    expect(parseCollapsed('["all", "folder-3"]')).toEqual(['all', 'folder-3']);
    expect(parseCollapsed('["all", 7, null]')).toEqual(['all']);
  });

  it('treats anything unparseable as nothing collapsed — never a crash', () => {
    for (const raw of ['', 'null', '{oops', '"all"', '[1,2]', '   ']) {
      expect(parseCollapsed(raw)).toEqual([]);
    }
  });

  it('round-trips through encode/parse', () => {
    expect(encodeCollapsed(['all'])).toBe('["all"]');
    expect(parseCollapsed(encodeCollapsed(['all', 'unfiled']))).toEqual(['all', 'unfiled']);
  });

  it('toggling adds, removes and never duplicates or reorders the rest', () => {
    let keys: string[] = [];
    keys = [...toggleCollapsed(keys, 'folder-1')];
    expect(keys).toEqual(['folder-1']);
    keys = [...toggleCollapsed(keys, 'unfiled')];
    expect(keys).toEqual(['folder-1', 'unfiled']);
    keys = [...toggleCollapsed(keys, 'folder-1')];
    expect(keys).toEqual(['unfiled']);
    keys = [...toggleCollapsed(keys, 'unfiled')];
    expect(keys).toEqual([]);
  });

  it('a collapse is remembered across a save/load cycle', () => {
    let raw: string | null = null;
    const store = {
      load: () => parseCollapsed(raw ?? ''),
      save: (keys: Set<string>) => {
        // What the drawer writes: a set in, JSON array out.
        raw = encodeCollapsed([...keys]);
      },
    };
    store.save(toggleCollapsed(store.load(), 'folder-7'));
    expect(store.load()).toEqual(['folder-7']);
    store.save(toggleCollapsed(store.load(), 'unfiled'));
    expect(store.load()).toEqual(['folder-7', 'unfiled']);
  });

  it('shares the storage key with no other preference', () => {
    // A collapsed group must not overwrite theme/density/photos/etc.
    const preferenceKeys = ['theme', 'density', 'photos', 'photo-side', 'tags', 'score'];
    expect(preferenceKeys).not.toContain(COLLAPSED_KEY);
  });
});

describe('the count beside the title', () => {
  const list: FeedList = {
    feeds: [
      { id: 1, title: 'A', unread: 4, hidden: 2, saved: 0, paused: false, tags: [], folder_id: 5 },
      { id: 2, title: 'B', unread: 3, hidden: 0, saved: 0, paused: false, tags: [], folder_id: 5 },
    ],
    folders: [{ id: 5, name: 'Tech' }], unread: 9, saved: 1, hidden: 2,
  };
  it.each([
    [{ kind: 'all' }, 9], [{ kind: 'saved' }, 1], [{ kind: 'hidden' }, 2], [{ kind: 'hidden', feed: 1 }, 2],
    [{ kind: 'feed', id: 1 }, 4], [{ kind: 'folder', id: 5 }, 7], [{ kind: 'feed', id: 99 }, null],
  ] as const)('%j holds %s', (base, n) => {
    expect(selectionCount({ base }, list)).toBe(n);
  });
  it('is not known for a topic, or before the feeds load', () => {
    expect(selectionCount({ base: { kind: 'all' }, topic: 'cities' }, list)).toBeNull();
    expect(selectionCount({ base: { kind: 'all' } }, null)).toBeNull();
  });
});
