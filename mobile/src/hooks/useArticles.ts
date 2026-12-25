import { useCallback, useEffect, useRef, useState } from 'react';

import type { Article, BetterNewsClient } from '@shared/api';

import { describeError, isAuthFailure } from '../errors';
import { selectionQuery, type Selection } from '../listFilter';
import type { Sort } from '../preferences';
import type { MergeArticle } from './useArticleActions';

const PAGE_SIZE = 30;

/** The knobs the header and the drawer own: what to order by, which list is
 *  selected, and a query. */
export interface ListOptions {
  sort?: Sort;
  /** What the drawer picked; absent means "All feeds". */
  selection?: Selection;
  /** Non-empty and the list *is* the search result — see `configure`. */
  search?: string;
}

export interface ArticleListState {
  articles: Article[];
  /** The very first load, when there is nothing on screen yet. */
  loading: boolean;
  refreshing: boolean;
  loadingMore: boolean;
  atEnd: boolean;
  error: string | null;
  refresh: () => void;
  loadMore: () => void;
  merge: MergeArticle;
  clearError: () => void;
  /** Replace the sort/query and reload page one. */
  configure: (next: ListOptions) => void;
}

/**
 * `next_offset` is exact — Phase A collapses duplicate clusters in SQL — so
 * this is insurance against two pages fetched either side of a refresh, not a
 * second implementation of the collapsing. Duplicate keys crash a FlatList.
 */
function append(prev: Article[], page: Article[]): Article[] {
  const seen = new Set(prev.map((a) => a.id));
  return [...prev, ...page.filter((a) => !seen.has(a.id))];
}

export function useArticles(
  client: BetterNewsClient,
  initial: ListOptions = {},
): ArticleListState {
  const [articles, setArticles] = useState<Article[]>([]);
  const [phase, setPhase] = useState<'first' | 'refresh' | 'more' | null>('first');
  const [atEnd, setAtEnd] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Refs, not state: `load` has to stay a stable callback or FlatList's
  // onEndReached re-fires on every render that changes the offset. The options
  // live here for the same reason — they change on a keystroke, not a mount.
  const nextOffset = useRef<number | null>(0);
  // The newest load wins: picking another list while one still loads must show the picked one.
  const running = useRef<symbol | null>(null);
  const options = useRef<ListOptions>(initial);

  const load = useCallback(
    async (mode: 'first' | 'refresh' | 'more') => {
      if (running.current && mode === 'more') return;
      const offset = mode === 'more' ? nextOffset.current : 0;
      if (offset === null) return; // already at the end

      const me = Symbol(mode);
      running.current = me;
      setPhase(mode);
      setError(null);
      try {
        // A query replaces the list rather than extending it, and its answer is
        // capped by the server: there is no next page to reach for.
        const query = options.current.search?.trim() ?? '';
        if (query) {
          const found = await client.search(query);
          if (running.current !== me) return;
          nextOffset.current = null;
          setAtEnd(true);
          setArticles(found.articles);
          return;
        }

        const page = await client.articles(
          selectionQuery(options.current.selection ?? { base: { kind: 'all' } }, {
            sort: options.current.sort,
            offset,
            limit: PAGE_SIZE,
          }),
        );
        if (running.current !== me) return;
        nextOffset.current = page.next_offset;
        setAtEnd(page.next_offset === null);
        setArticles((prev) =>
          mode === 'more' ? append(prev, page.articles) : page.articles,
        );
      } catch (e: unknown) {
        if (running.current === me && !isAuthFailure(e)) setError(describeError(e));
      } finally {
        if (running.current === me) {
          running.current = null;
          setPhase(null);
        }
      }
    },
    [client],
  );

  useEffect(() => {
    void load('first');
  }, [load]);

  const refresh = useCallback(() => {
    void load('refresh');
  }, [load]);

  const loadMore = useCallback(() => {
    void load('more');
  }, [load]);

  // The web reloads page one the moment sort or the query changes; a second
  // page fetched under an old order would stitch itself onto a new list.
  const configure = useCallback(
    (next: ListOptions) => {
      options.current = next;
      void load('first');
    },
    [load],
  );

  const merge = useCallback<MergeArticle>((id, patch) => {
    setArticles((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return {
    articles,
    loading: phase === 'first',
    refreshing: phase === 'refresh',
    loadingMore: phase === 'more',
    atEnd,
    error,
    refresh,
    loadMore,
    merge,
    clearError,
    configure,
  };
}
