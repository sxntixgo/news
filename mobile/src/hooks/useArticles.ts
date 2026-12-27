import { useCallback, useEffect, useRef, useState } from 'react';

import { isNetworkError, type Article, type BetterNewsClient } from '@shared/api';

import { describeError, isAuthFailure } from '../errors';
import { keepLast, readLast } from '../lastList';
import { ALL_FEEDS, selectionQuery, type Selection } from '../listFilter';
import type { Sort } from '../preferences';
import type { MergeArticle } from './useArticleActions';

const PAGE_SIZE = 30;

export interface ArticleListState {
  articles: Article[];
  /** The very first load, when there is nothing on screen yet. */
  loading: boolean;
  refreshing: boolean;
  loadingMore: boolean;
  atEnd: boolean;
  error: string | null;
  /** The server does not answer: these are the articles it sent at this time (milliseconds). */
  keptAt: number | null;
  refresh: () => void;
  /** Page one again in the background: no spinner, and a failure leaves the list as it is. */
  refreshQuietly: () => void;
  loadMore: () => void;
  merge: MergeArticle;
}

/**
 * `next_offset` is exact — the server collapses duplicate clusters in SQL — so
 * this is insurance against two pages fetched either side of a refresh, not a
 * second implementation of the collapsing. Duplicate keys crash a FlatList.
 */
function append(prev: Article[], page: Article[]): Article[] {
  const seen = new Set(prev.map((a) => a.id));
  return [...prev, ...page.filter((a) => !seen.has(a.id))];
}

/**
 * A list of articles, page by page: the ones `selection` picks or, with `search`, the ones it finds
 * (nothing for an empty search). Page one loads again when any of these change.
 */
export function useArticles(
  client: BetterNewsClient,
  { sort, selection = ALL_FEEDS, search }: { sort?: Sort; selection?: Selection; search?: string },
): ArticleListState {
  const [articles, setArticles] = useState<Article[]>([]);
  const [phase, setPhase] = useState<'first' | 'refresh' | 'more' | null>('first');
  const [atEnd, setAtEnd] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [keptAt, setKeptAt] = useState<number | null>(null);

  const nextOffset = useRef<number | null>(0);
  // The newest load wins: picking another list while one still loads must show the picked one.
  const running = useRef<symbol | null>(null);

  const load = useCallback(
    async (mode: 'first' | 'refresh' | 'more' | 'quiet') => {
      if (running.current && (mode === 'more' || mode === 'quiet')) return;
      const offset = mode === 'more' ? nextOffset.current : 0;
      if (offset === null) return; // already at the end

      /** The search's answer is capped by the server: there is no next page. */
      const ask = async (): Promise<{ articles: Article[]; next_offset: number | null }> => {
        if (search === undefined) return client.articles(selectionQuery(selection, { sort, offset, limit: PAGE_SIZE }));
        return { articles: search ? (await client.search(search)).articles : [], next_offset: null };
      };

      // The list the app opens with is the one worth keeping.
      const home = search === undefined && mode !== 'more' && selection.base.kind === 'all' && !selection.topic;

      const me = Symbol(mode);
      running.current = me;
      if (mode !== 'quiet') {
        setPhase(mode);
        setError(null);
      }
      try {
        const page = await ask();
        if (running.current !== me) return;
        nextOffset.current = page.next_offset;
        setAtEnd(page.next_offset === null);
        setKeptAt(null);
        if (home) void keepLast({ articles: page.articles, at: Date.now() });
        setArticles((prev) => (mode === 'more' ? append(prev, page.articles) : page.articles));
      } catch (e: unknown) {
        if (running.current !== me || isAuthFailure(e) || mode === 'quiet') return;
        const last = home && isNetworkError(e) ? readLast() : null;
        if (last?.articles.length) {
          nextOffset.current = null;
          setAtEnd(true);
          setKeptAt(last.at);
          setArticles(last.articles);
        } else setError(describeError(e));
      } finally {
        if (running.current === me) {
          running.current = null;
          setPhase(null);
        }
      }
    },
    [client, sort, selection, search],
  );

  useEffect(() => { void load('first'); }, [load]);
  const refresh = useCallback(() => { void load('refresh'); }, [load]);
  const refreshQuietly = useCallback(() => { void load('quiet'); }, [load]);
  const loadMore = useCallback(() => { void load('more'); }, [load]);
  const merge = useCallback<MergeArticle>((id, patch) => {
    setArticles((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  }, []);

  return { articles, loading: phase === 'first', refreshing: phase === 'refresh', loadingMore: phase === 'more', atEnd, error, keptAt, refresh, refreshQuietly, loadMore, merge };
}
