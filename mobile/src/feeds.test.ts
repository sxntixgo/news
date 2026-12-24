/**
 * The Manage-feeds screen's field parsing and grouping, tested without a
 * renderer — component tests do not run under jest-expo with React 19 (see
 * logic.test.ts), and on the phone these rules replace browser widgets
 * (`type=number`, `<select>`) that enforced them for free on the web.
 */
import type { FolderWithCount, ManagedFeed } from '@shared/api';

import { groupFeedsByFolder, parseTags, parseThreshold } from './feeds';

describe('threshold field', () => {
  it('treats blank as "use the global threshold"', () => {
    expect(parseThreshold('')).toEqual({ ok: true, value: null });
    expect(parseThreshold('   ')).toEqual({ ok: true, value: null });
  });

  it('accepts a number between 0 and 1, bounds included', () => {
    expect(parseThreshold('0')).toEqual({ ok: true, value: 0 });
    expect(parseThreshold('0.35')).toEqual({ ok: true, value: 0.35 });
    expect(parseThreshold('1')).toEqual({ ok: true, value: 1 });
  });

  it('rejects anything outside 0–1', () => {
    expect(parseThreshold('-0.1').ok).toBe(false);
    expect(parseThreshold('1.01').ok).toBe(false);
  });

  it('rejects text that is not a single number', () => {
    expect(parseThreshold('abc').ok).toBe(false);
    expect(parseThreshold('0.5 0.8').ok).toBe(false);
    // Number() accepts these; a threshold of Infinity or NaN would poison the scorer.
    expect(parseThreshold('Infinity').ok).toBe(false);
    expect(parseThreshold('0x2').ok).toBe(false);
  });
});

describe('tags field', () => {
  it('splits on commas and trims each tag', () => {
    expect(parseTags('world, politics')).toEqual(['world', 'politics']);
  });

  it('drops empty entries — trailing commas are not tags', () => {
    expect(parseTags('a,,b, ,')).toEqual(['a', 'b']);
    expect(parseTags('')).toEqual([]);
    expect(parseTags('  ,  ')).toEqual([]);
  });
});

function feed(id: number, folder_id: number | null): ManagedFeed {
  return {
    id,
    url: `https://example.com/${id}.xml`,
    title: `Feed ${id}`,
    paused: false,
    last_polled_at: null,
    last_success_at: null,
    last_error: null,
    consecutive_failures: 0,
    score_threshold: null,
    tags: [],
    folder_id,
  };
}

function folder(id: number, name: string): FolderWithCount {
  return { id, name, feeds: 0 };
}

describe('grouping feeds by folder', () => {
  it('orders folders by name and puts unfiled feeds last', () => {
    const groups = groupFeedsByFolder(
      [feed(1, 2), feed(2, null), feed(3, 1)],
      [folder(2, 'World'), folder(1, 'Local')],
    );
    expect(groups.map((g) => g.name)).toEqual(['Local', 'World', '']);
    expect(groups.map((g) => g.feeds.map((f) => f.id))).toEqual([[3], [1], [2]]);
  });

  it('keeps a folder with no feeds visible, so an empty folder is not lost', () => {
    const groups = groupFeedsByFolder([feed(1, null)], [folder(9, 'Ideas')]);
    expect(groups.map((g) => g.name)).toEqual(['Ideas', '']);
    expect(groups[0].feeds).toEqual([]);
  });

  it('omits the unfiled group when every feed is filed', () => {
    const groups = groupFeedsByFolder([feed(1, 7)], [folder(7, 'Only')]);
    expect(groups.map((g) => g.id)).toEqual([7]);
  });

  it('treats a folder id the list does not know as unfiled', () => {
    const groups = groupFeedsByFolder([feed(1, 404)], [folder(7, 'Only')]);
    expect(groups.map((g) => g.id)).toEqual([7, null]);
    expect(groups[1].feeds.map((f) => f.id)).toEqual([1]);
  });

  it('does not reorder the caller lists in place', () => {
    const feeds = [feed(2, 2), feed(1, 1)];
    const folders = [folder(2, 'World'), folder(1, 'Local')];
    groupFeedsByFolder(feeds, folders);
    expect(feeds.map((f) => f.id)).toEqual([2, 1]);
    expect(folders.map((d) => d.name)).toEqual(['World', 'Local']);
  });
});
