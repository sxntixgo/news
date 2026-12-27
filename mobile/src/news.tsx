import { usePathname, useRouter } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { NEW_ARTICLES_EVERY_MS, newArticlesWatch, type Article, type FeedList } from '@shared/api';

import { plural } from './article';
import { useToast } from './ds';
import { describeError, isAuthFailure } from './errors';
import { useArticleActions, type MergeArticle } from './hooks/useArticleActions';
import { useArticles } from './hooks/useArticles';
import { useRefresh } from './hooks/useRefresh';
import { ALL_FEEDS, selectionQuery, type BaseSelection, type Selection } from './listFilter';
import type { Sort } from './preferences';
import { useSession } from './session';

/** What every page shares: the open list, the search, the feeds, and what can be done to an article. */
function useNewsState() {
  const router = useRouter();
  const { client, me } = useSession();
  const toast = useToast();

  const [sort, setSort] = useState<Sort>('date');
  const [selection, setSelection] = useState<Selection>(ALL_FEEDS);
  const list = useArticles(client, { sort, selection });

  const [searchText, setSearchText] = useState('');
  /** What is searched for: the field, 250 ms later, or every key would be a full search. */
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(searchText.trim()), searchText ? 250 : 0);
    return () => clearTimeout(timer);
  }, [searchText]);
  const found = useArticles(client, { search: query });

  /** The article beside the list, on an iPad. Phones open it as a page of its own. */
  const [openId, setOpenId] = useState<number | null>(null);

  const { merge: mergeList, refresh: reloadList } = list;
  const { merge: mergeFound } = found;
  const merge = useCallback<MergeArticle>((id, patch) => { mergeList(id, patch); mergeFound(id, patch); }, [mergeList, mergeFound]);
  const actions = useArticleActions(client, merge);

  const [feeds, setFeeds] = useState<FeedList | null>(null);
  const loadFeeds = useCallback(() => { client.feeds().then(setFeeds).catch(() => undefined); }, [client]);
  useEffect(loadFeeds, [loadFeeds]);
  const names = useMemo(() => new Map((feeds?.feeds ?? []).map((f) => [f.id, f.title])), [feeds]);
  const feedName = useCallback((a: Article) => (a.feed_id === null ? undefined : names.get(a.feed_id)), [names]);

  const [newArticles, setNewArticles] = useState(false);
  const reload = useCallback(() => { setNewArticles(false); reloadList(); loadFeeds(); }, [reloadList, loadFeeds]);

  // New articles arrive by themselves: when a pipeline run has finished, the list at rest (on screen,
  // at its top, nothing open, no search) gets page one again in place; otherwise "New articles" is
  // offered above it, so nothing moves under someone reading. Asked every two minutes while the app
  // is in front, and at once when it comes back.
  const pathname = usePathname();
  const scrolledDown = useRef(false);
  const listScrolled = useCallback((y: number) => { scrolledDown.current = y > 80; }, []);
  const onNewArticles = useRef(() => {});
  onNewArticles.current = () => {
    loadFeeds();
    if (pathname === '/' && openId === null && !query && !scrolledDown.current) list.refreshQuietly();
    else setNewArticles(true);
  };
  useEffect(() => {
    const fresh = newArticlesWatch();
    const tick = () => { Promise.resolve().then(() => client.status()).then((st) => { if (fresh(st)) onNewArticles.current(); }).catch(() => undefined); };
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => { if (!timer) { tick(); timer = setInterval(tick, NEW_ARTICLES_EVERY_MS); } };
    const stop = () => { if (timer) clearInterval(timer); timer = null; };
    if (AppState.currentState !== 'background') start();
    const sub = AppState.addEventListener('change', (s) => (s === 'active' ? start() : stop()));
    return () => { stop(); sub.remove(); };
  }, [client]);
  // A 401 has already gone back to sign-in.
  const fail = useCallback((e: unknown) => { if (!isAuthFailure(e)) toast(describeError(e), 'error'); }, [toast]);
  const { refreshing, refresh } = useRefresh(client, reload, fail);
  const { error: voteError, clearError } = actions;
  useEffect(() => {
    if (!voteError) return;
    toast(voteError, 'error');
    clearError();
  }, [voteError, clearError, toast]);

  const markAllRead = async () => {
    try {
      const { dismissed } = await client.dismissAll(selectionQuery(selection, {}));
      toast(dismissed === undefined ? 'Marked all read.' : `Marked ${plural(dismissed, 'article')} read.`);
      setOpenId(null);
      reload();
    } catch (e: unknown) { fail(e); }
  };
  const dismiss = useCallback((a: Article) => {
    client.dismiss(a.id).then((updated) => merge(a.id, updated)).catch(fail);
  }, [client, merge, fail]);

  /** Another list starts clean: no topic, no search, no article from the old one. */
  const choose = useCallback((base: BaseSelection, topic?: string) => {
    setSelection({ base, topic });
    setSearchText('');
    setOpenId(null);
    router.dismissTo('/');
  }, [router]);

  return {
    admin: me.role === 'admin', list, found, query, searchText, setSearchText, sort, setSort, selection, choose, openId, setOpenId,
    feeds, feedName, actions, merge, dismiss, markAllRead, refreshing, refresh, reload, newArticles, listScrolled,
  };
}

const NewsContext = createContext<ReturnType<typeof useNewsState> | null>(null);

export function NewsProvider({ children }: { children: ReactNode }) {
  return <NewsContext.Provider value={useNewsState()}>{children}</NewsContext.Provider>;
}

export function useNews() {
  const news = useContext(NewsContext);
  if (!news) throw new Error('useNews() outside a NewsProvider');
  return news;
}
