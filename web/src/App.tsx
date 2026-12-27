import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isNetworkError, NEW_ARTICLES_EVERY_MS, newArticlesWatch } from '@shared/api';
import type { Article, FeedList, ListQuery, Me } from '@shared/api';
import { api, setAuthFailureHandler } from './api/client';
import { useArticles } from './api/useArticles';
import { ArticleCard } from './components/ArticleCard';
import { CommandPalette, type Command } from './components/CommandPalette';
import { FeedTree, KeptRows } from './components/FeedTree';
import { Reader } from './components/Reader';
import { ShortcutsOverlay } from './components/ShortcutsOverlay';
import { useToast } from './components/Toast';
import { cx, Empty, Icon, Loading, Note, useMedia } from './daylight/ui';
import { PageHead, Shell, SidebarButton, useShell, useShellMode } from './daylight/Shell';
import { useFeedback } from './useFeedback';
import { applyDensity, loadDensity, setDensity, type Density } from './density';
import { askForNotificationsOnce, drawFavicon, notifyHighScores } from './favicon';
import { filterCount, filterTitle, type Filter } from './filter';
import { isEditableTarget } from './keyboard';
import { applyPhotos, loadPhotos, setPhotos, type Photos } from './photos';
import { applyPhotoSide, loadPhotoSide, setPhotoSide, type PhotoSide } from './photoSide';
import { watchConnectivity } from './pwa';
import { CallLog } from './screens/CallLog';
import { FeedsPage } from './screens/FeedsPage';
import { ForcedPasswordChange } from './screens/ForcedPasswordChange';
import { isYours, Settings } from './screens/Settings';
import { SignIn } from './screens/SignIn';
import { applyTags, loadTags, setTags, type Tags } from './tags';
import { applyTextSize, loadTextSize, setTextSize, type TextSize } from './textSize';
import { applyTheme, loadTheme, setTheme, watchSystemTheme, type ThemePreference } from './theme';
import { useRefresh } from './useRefresh';
import { useSwipe } from './useSwipe';
import { useView } from './useView';

/** The preferences of this device, all in Settings, View. */
export interface ViewPrefs {
  photos: Photos;
  photoSide: PhotoSide;
  density: Density;
  tags: Tags;
  textSize: TextSize;
  sort: 'date' | 'score';
  theme: ThemePreference;
}

/** From here the article opens beside the list. */
const TWO_PANES = '(min-width: 1200px)';

export default function App() {
  // The cookie is HttpOnly, so the page cannot tell whether it is signed in by looking: it asks once.
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  // Not the same as signed out. A server this browser cannot reach once looked like a rejected
  // password: /me failed, the app said "signed out", and the form could not reach the server either.
  const [unreachable, setUnreachable] = useState(false);
  const [retries, setRetries] = useState(0);
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    // Also after signing in: the first call answered 401, so nobody knows yet who the reader is.
    if (signedIn === false) return;
    api.me()
      .then((u) => { setMe(u); setSignedIn(true); setUnreachable(false); })
      .catch((e: unknown) => {
        if (isNetworkError(e)) setUnreachable(true);
        else { setUnreachable(false); setSignedIn(false); }
      });
  }, [signedIn, retries]);
  // A 401 from anywhere goes back to sign-in instead of showing an empty list.
  useEffect(() => setAuthFailureHandler(() => setSignedIn(false)), []);

  const toast = useToast();
  const mode = useShellMode();
  const twoPanes = useMedia(TWO_PANES);
  const { view, section, go } = useView();
  const isAdmin = me?.role === 'admin';

  const [prefs, setPrefs] = useState<ViewPrefs>(() => ({
    photos: loadPhotos(), photoSide: loadPhotoSide(), density: loadDensity(), tags: loadTags(), textSize: loadTextSize(), sort: 'date', theme: loadTheme(),
  }));
  const changePrefs = useCallback((patch: Partial<ViewPrefs>) => {
    if (patch.photos) setPhotos(patch.photos);
    if (patch.photoSide) setPhotoSide(patch.photoSide);
    if (patch.density) setDensity(patch.density);
    if (patch.tags) setTags(patch.tags);
    if (patch.textSize) setTextSize(patch.textSize);
    if (patch.theme) setTheme(patch.theme);
    setPrefs((p) => ({ ...p, ...patch }));
  }, []);
  useEffect(() => {
    applyPhotos(prefs.photos);
    applyPhotoSide(prefs.photoSide);
    applyDensity(prefs.density);
    applyTags(prefs.tags);
    applyTextSize(prefs.textSize);
  }, [prefs]);
  useEffect(() => {
    applyTheme(prefs.theme);
    return watchSystemTheme(() => prefs.theme);
  }, [prefs.theme]);

  const [feeds, setFeeds] = useState<FeedList | null>(null);
  const [filter, setFilter] = useState<Filter>({});
  const [searchOpen, setSearchOpen] = useState(false);
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  // Debounced: a request for every key would load the server for results nobody reads.
  useEffect(() => {
    const id = window.setTimeout(() => setSearch(text.trim()), 250);
    return () => window.clearTimeout(id);
  }, [text]);
  /** Bumped to load the list again. */
  const [reloads, setReloads] = useState(0);
  const reload = useCallback(() => setReloads((n) => n + 1), []);
  const [focused, setFocused] = useState(-1);
  const [reading, setReading] = useState<number | null>(null);
  /** Which way the open article came: it moves in from that side. */
  const [came, setCame] = useState<1 | -1 | null>(null);
  const open = useCallback((id: number) => { setCame(null); setReading(id); }, []);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const feedback = useFeedback();
  const [showPalette, setShowPalette] = useState(false);
  const [online, setOnline] = useState(true);
  useEffect(() => watchConnectivity(setOnline), []);

  const { feed, folder, saved, hidden, dismissed, topic } = filter;
  const query = { feed, folder, saved, hidden, dismissed, topic, sort: prefs.sort, limit: 50, reloads } as ListQuery & { reloads: number };
  const { articles, diagnosis, loading, error, loadMore, refreshQuietly, hasMore, patch } = useArticles(query, signedIn === true, search);

  /**
   * The dismissed articles are the same list, asked for separately: the two page on their own, and
   * nothing is fetched until someone asks.
   */
  const [showDismissed, setShowDismissed] = useState(false);
  const pile = useArticles({ ...query, dismissed: true }, signedIn === true && showDismissed, '');
  // Search, Hidden and Saved are each their own answer to what to look at; Saved already holds dismissed ones.
  const offersDismissed = !search && !hidden && !saved && !dismissed;
  const patchPile = pile.patch;
  // An article can be in either list, so both get the update: `patch` ignores ids it does not hold.
  const patchBoth = useCallback((a: Article) => { patch(a); patchPile(a); }, [patch, patchPile]);

  // One scroll, two lists: the pile continues where the unread ones end.
  const morePile = pile.loadMore;
  const moreToLoad = hasMore || (showDismissed && pile.hasMore);
  const loadNext = useCallback(() => {
    if (hasMore) loadMore();
    else if (showDismissed) morePile();
  }, [hasMore, loadMore, showDismissed, morePile]);
  const sentinel = useCallback((node: HTMLDivElement | null) => {
    if (!node || !moreToLoad) return;
    const io = new IntersectionObserver((entries) => { if (entries[0]?.isIntersecting) loadNext(); });
    io.observe(node);
    return () => io.disconnect();
  }, [moreToLoad, loadNext]);

  useEffect(() => {
    if (signedIn) void api.feeds().then(setFeeds).catch(() => {});
  }, [signedIn, articles.length, reloads]);
  useEffect(() => { if (feeds) drawFavicon(feeds.unread); }, [feeds]);
  // New articles arrive by themselves: when a pipeline run has finished, a reader at rest (the list
  // in view and scrolled to its top, nothing open, no search) gets page one again in place; anyone
  // else is offered it, so the list never moves under someone reading it.
  const onNewArticles = useRef(() => {});
  onNewArticles.current = () => {
    void api.feeds().then(setFeeds).catch(() => {});
    const scroller = document.querySelector('.listpane > .scroll');
    const atTop = window.scrollY < 80 && (scroller?.scrollTop ?? 0) < 80;
    if (view === 'list' && reading === null && !search && !searchOpen && atTop) refreshQuietly();
    else toast('There are new articles.', { action: { label: 'Show them', onClick: reload } });
  };
  useEffect(() => {
    if (signedIn !== true) return;
    askForNotificationsOnce();
    const fresh = newArticlesWatch();
    // The server names each high scorer once per reader, so there is nothing to remember here.
    const tick = () => api.status().then((st) => {
      notifyHighScores(st.high_score);
      if (fresh(st)) onNewArticles.current();
    }).catch(() => {});
    void tick();
    const id = window.setInterval(tick, NEW_ARTICLES_EVERY_MS);
    // A tab in the background for an hour asks once when it is looked at again, not an hour later.
    const back = () => { if (document.visibilityState === 'visible') void tick(); };
    document.addEventListener('visibilitychange', back);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', back); };
  }, [signedIn]);

  const closeSearch = useCallback(() => { setSearchOpen(false); setText(''); setSearch(''); }, []);
  /** Any other list: the row in focus, the open pile and the search belong to the old one. */
  const choose = useCallback((next: Filter) => {
    setFilter(next);
    setFocused(-1);
    setShowDismissed(false);
    closeSearch();
    setReading(null);
    go('list');
  }, [go, closeSearch]);
  const openSearch = useCallback(() => {
    go('list');
    setSearchOpen(true);
    document.getElementById('search')?.focus();
  }, [go]);
  const signOut = useCallback(() => { void api.logout().finally(() => setSignedIn(false)); }, []);
  const go2 = useCallback((v: Parameters<typeof go>[0], s?: string) => { setReading(null); go(v, s); }, [go]);

  const vote = useCallback((a: Article, value: 1 | -1) => {
    void api.vote(a.id, value).then(patchBoth).catch(() => toast('Could not save your vote. Try again.', { tone: 'error' }));
  }, [patchBoth, toast]);
  const save = useCallback((a: Article) => {
    void api.save(a.id).then(patchBoth).catch(() => toast('Could not save the article. Try again.', { tone: 'error' }));
  }, [patchBoth, toast]);
  const markAllRead = useCallback(async () => {
    try {
      const { dismissed } = await api.dismissAll({ feed, folder, saved, hidden, topic });
      toast(dismissed === undefined ? 'Marked all read.' : `Marked ${dismissed} ${dismissed === 1 ? 'article' : 'articles'} read.`);
      setReading(null);
      reload();
    } catch {
      toast('Could not mark them read. Try again.', { tone: 'error' });
    }
  }, [feed, folder, saved, hidden, topic, toast, reload]);
  const { refreshing, refresh } = useRefresh(
    useCallback(() => { reload(); toast('Refreshed your feeds.'); }, [reload, toast]),
    useCallback(() => toast('Could not refresh your feeds. Try again.', { tone: 'error' }), [toast]),
  );

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowPalette(true);
        return;
      }
      if (isEditableTarget(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('.dl-overlay')) return;
      if (e.key === '?') return setShowShortcuts(true);
      if (e.key === '/') { e.preventDefault(); return openSearch(); }
      if (view !== 'list') return;
      const current = articles[focused];
      switch (e.key) {
        case 'Escape': setReading(null); break;
        case 'j': e.preventDefault(); setFocused((i) => Math.min(i + 1, articles.length - 1)); break;
        case 'k': e.preventDefault(); setFocused((i) => Math.max(i - 1, 0)); break;
        case 'l': if (current) vote(current, 1); break;
        case 'd': if (current) vote(current, -1); break;
        case 's': if (current) save(current); break;
        case 'o': if (current) window.open(current.url, '_blank', 'noopener,noreferrer'); break;
        case 'r': if (current) open(current.id); break;
        case 'D': e.preventDefault(); void markAllRead(); break;
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [articles, focused, view, vote, save, markAllRead, openSearch, open]);

  useSwipe(
    useCallback((id: number) => { void api.vote(id, 1).then(patchBoth).catch(() => {}); }, [patchBoth]),
    useCallback((id: number) => { void api.dismiss(id).then(patchBoth).catch(() => {}); }, [patchBoth]),
    signedIn === true,
  );

  /** The article before (-1) or after (1) the open one, in the order of the list on screen. */
  const openPile = showDismissed && offersDismissed;
  const readable = useMemo(() => (openPile ? [...articles, ...pile.articles] : articles), [openPile, articles, pile.articles]);
  const place = reading === null ? -1 : readable.findIndex((a) => a.id === reading);
  const beside = (way: 1 | -1) => {
    const other = place < 0 ? undefined : readable[place + way];
    return other && (() => { setCame(way); setReading(other.id); });
  };
  // Reading on loads the next page of the list before it runs out.
  useEffect(() => {
    if (place >= 0 && moreToLoad && place >= readable.length - 3) loadNext();
  }, [place, readable.length, moreToLoad, loadNext]);

  const commands = useMemo<Command[]>(() => [
    { id: 'all', label: 'Go to all feeds', run: () => choose({}) },
    { id: 'saved', label: 'Go to saved articles', run: () => choose({ saved: true }) },
    { id: 'hidden', label: 'Go to hidden articles', run: () => choose({ hidden: true }) },
    { id: 'read', label: 'Go to read articles', run: () => choose({ dismissed: true }) },
    { id: 'search', label: 'Search articles', run: openSearch },
    { id: 'sort-date', label: 'Sort by date', run: () => changePrefs({ sort: 'date' }) },
    { id: 'sort-score', label: 'Sort by score', run: () => changePrefs({ sort: 'score' }) },
    { id: 'density', label: prefs.density === 'compact' ? 'Show summaries in the list' : 'Make the list compact',
      run: () => changePrefs({ density: prefs.density === 'compact' ? 'comfortable' : 'compact' }) },
    { id: 'photos', label: prefs.photos === 'on' ? 'Hide photos' : 'Show photos',
      run: () => changePrefs({ photos: prefs.photos === 'on' ? 'off' : 'on' }) },
    { id: 'tags', label: prefs.tags === 'on' ? 'Hide tags' : 'Show tags',
      run: () => changePrefs({ tags: prefs.tags === 'on' ? 'off' : 'on' }) },
    { id: 'theme-light', label: 'Use the light theme', run: () => changePrefs({ theme: 'light' }) },
    { id: 'theme-dark', label: 'Use the dark theme', run: () => changePrefs({ theme: 'dark' }) },
    { id: 'theme-system', label: 'Use the theme of this device', run: () => changePrefs({ theme: 'system' }) },
    { id: 'profile', label: 'Open your profile', run: () => go2('settings', 'profile') },
    { id: 'feeds', label: 'Manage feeds', run: () => go2('settings', 'feeds') },
    // Only for an admin. The server checks again: this is about not showing a door that answers 403.
    ...(isAdmin ? [
      { id: 'settings', label: 'Open server settings', run: () => go2('settings', 'server') },
      { id: 'users', label: 'Manage users', run: () => go2('settings', 'users') },
      { id: 'insights', label: 'Open your stats', run: () => go2('settings', 'stats') },
      { id: 'log', label: 'Open the model log', run: () => go2('log') },
    ] : []),
    { id: 'signout', label: 'Sign out', run: signOut },
    { id: 'shortcuts', label: 'Show keyboard shortcuts', run: () => setShowShortcuts(true) },
    ...(feeds?.feeds ?? []).map((f) => ({ id: `feed-${f.id}`, label: `Go to ${f.title}`, run: () => choose({ feed: f.id }) })),
    ...(feeds?.folders ?? []).map((d) => ({ id: `folder-${d.id}`, label: `Go to folder ${d.name}`, run: () => choose({ folder: d.id }) })),
  ], [feeds, isAdmin, prefs, choose, openSearch, changePrefs, go2, signOut]);

  const feedName = useCallback((a: Article) => feeds?.feeds.find((f) => f.id === a.feed_id)?.title, [feeds]);

  // Before "signed out": a page from the service worker's cache looks like a live one.
  if (unreachable) {
    return (
      <div className="dl-signin">
        <main role="alert">
          <Empty icon="network" title="Can't reach Better News"
                 action={<button type="button" className="dl-btn is-primary" onClick={() => setRetries((n) => n + 1)}>Try again</button>}>
            This page is an offline copy. Signing in, and everything else, needs a connection to the server.
          </Empty>
        </main>
      </div>
    );
  }
  if (signedIn === null) return <div className="dl-signin"><Loading rows={0} label="Loading…" /></div>;
  if (!signedIn) return <SignIn onDone={() => setSignedIn(true)} />;
  // Before anything else an account with a reset password can reach.
  if (me?.must_change_password) {
    // null, not true: it asks /me again, which clears the flag, or signs out.
    return <ForcedPasswordChange username={me.username} onDone={() => setSignedIn(null)} />;
  }

  /** The server names a kind of problem; this app decides which page fixes it. */
  function fixDiagnosis(kind: string) {
    if (kind === 'no_feeds') return go2('settings', 'feeds');
    if (kind === 'all_hidden') return choose({ hidden: true });
    if (kind === 'not_polled') {
      void api.poll().then(reload).catch(() => toast('Could not refresh your feeds. Try again.', { tone: 'error' }));
      return;
    }
    return go2('settings', 'server');
  }

  const onList = view === 'list';
  const shown = onList && !search ? filter : null;
  const listed = reading === null ? undefined : (articles.find((a) => a.id === reading) ?? pile.articles.find((a) => a.id === reading));
  const readerKind = mode === 'phone' ? 'page' : twoPanes && onList ? 'pane' : 'panel';
  const reader = reading !== null && (
    <Reader key={reading} id={reading} listed={listed} kind={readerKind} feedName={feedName}
            onLoaded={patchBoth} onVote={vote} onSave={save} onClose={() => setReading(null)}
            onPrevious={beside(-1)} onNext={beside(1)} came={came} />
  );
  const card = (a: Article, i?: number) => (
    <ArticleCard key={a.id} article={a} focused={i !== undefined && i === focused} current={a.id === reading}
                 onOpen={(x) => open(x.id)} onVote={vote} onSave={save} feedName={feedName(a)}
                 onTopic={(t) => choose({ ...filter, topic: t })} />
  );

  const title = search ? 'Search' : filterTitle(filter, feeds);
  const count = search ? undefined : filterCount(filter, feeds);
  const heading = <>{title} {count !== undefined && <small className="count">{count}</small>}</>;
  /** What acts on the list, beside its name. */
  const tools = (
    <div className="listtools" role="toolbar" aria-label="List">
      <button type="button" className="dl-iconbtn" aria-label="Search" title="Search" aria-expanded={searchOpen} onClick={() => (searchOpen ? closeSearch() : openSearch())}><Icon name="search" /></button>
      {isAdmin && (
      <button type="button" className="dl-iconbtn" aria-label={refreshing ? 'Refreshing' : 'Refresh'} title="Refresh" disabled={refreshing} onClick={() => void refresh()}>
        <Icon name="refresh" className={refreshing ? 'is-turning' : undefined} />
      </button>
      )}
      {/* It marks the open list, not the results of a search, so it rests while searching. */}
      <button type="button" className="dl-iconbtn" aria-label="Mark all read" title="Mark all read" disabled={!!search || !!dismissed} onClick={() => void markAllRead()}>
        <Icon name="allread" />
      </button>
    </div>
  );
  const searchBox = searchOpen && (
    <div className="dl-search clearable">
      <Icon name="search" />
      <input id="search" className="dl-input" type="search" aria-label="Search articles" placeholder="Search articles" autoComplete="off" autoFocus
             value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') closeSearch(); }} />
      <button type="button" className="dl-iconbtn" aria-label="Close search" onClick={closeSearch}><Icon name="close" size={20} /></button>
    </div>
  );

  const list = (
    <>
      {topic && !search && (
        <div className="chips">
          <button type="button" className="dl-btn chip" aria-label={`Remove filter ${topic}`} onClick={() => choose({ ...filter, topic: undefined })}>
            {topic}<Icon name="close" size={18} />
          </button>
        </div>
      )}
      {error && <Note tone="err" role="alert" action={<button type="button" className="dl-btn" onClick={reload}>Try again</button>}>{error}</Note>}
      <div id="article-list">
        {articles.map((a, i) => card(a, i))}
        {loading && <Loading rows={articles.length ? 1 : 5} height={96} label="Loading articles…" />}
        {!loading && articles.length === 0 && !error && (
          search ? <Empty icon="search" title="Nothing found">No article matches “{search}”.</Empty>
          // The server says why. A bare "nothing to read" is how a wrong model went unnoticed three times.
          : diagnosis ? (
            <Empty icon="paper" title={diagnosis.title}
                   // Not for a plain reader when only an admin can fix it: a button that answers 403 looks broken.
                   action={diagnosis.action && (!diagnosis.admin_only || isAdmin) && (
                     <button type="button" className="dl-btn is-primary" onClick={() => fixDiagnosis(diagnosis.kind)}>{diagnosis.action}</button>
                   )}>
              {diagnosis.detail}
            </Empty>
          ) : <Empty icon="paper" title="Nothing to read">New articles show up here.</Empty>
        )}
        {/* Only once the unread ones have run out: more of what you dealt with must not be in the way. */}
        {offersDismissed && !hasMore && !loading && !error && (showDismissed ? (
          <>
            <h2 className="pile">Read</h2>
            {pile.articles.map((a) => card(a))}
            {pile.loading && <Loading rows={1} height={96} />}
            {!pile.loading && pile.articles.length === 0 && <p className="dl-muted pilenote">No read articles.</p>}
          </>
        ) : <button type="button" className="dl-btn pilebtn" onClick={() => setShowDismissed(true)}>Show read articles</button>)}
        <div ref={sentinel} />
      </div>
    </>
  );
  let page;
  if (view === 'feeds') {
    page = <FeedsPage feeds={feeds} filter={filter} isAdmin={isAdmin} onChoose={choose} go={go2} />;
  } else if (view === 'log' && isAdmin) page = <CallLog onBack={() => go2('settings', 'server')} />;
  else if (view === 'settings' && me) {
    page = <Settings section={section} me={me} prefs={prefs} onPrefs={changePrefs} go={go2} onSignOut={signOut}
                     onShortcuts={() => setShowShortcuts(true)} onChanged={reload} onFeedback={feedback.enabled ? feedback.open : undefined} onFeedbackChanged={feedback.recheck} />;
  } else if (twoPanes) {
    page = (
      <div className="panes">
        <section className="listpane" aria-label="Articles">
          <header className="listhead"><div><SidebarButton /><h1>{heading}</h1>{tools}</div>{searchBox}</header>
          <div className="scroll">{list}</div>
        </section>
        {reader || <section className="readerpane is-empty" aria-label="Article">{articles.length > 0 && <Empty icon="paper" title="Pick an article">It opens here.</Empty>}</section>}
      </div>
    );
  } else {
    page = (
      <>
        <div className="listhead"><PageHead title={heading} aside={tools} />{searchBox}</div>
        {list}
      </>
    );
  }

  return (
    <>
      <Shell
        app="news"
        mainClassName={cx(onList && twoPanes && 'has-panes', onList && !twoPanes && 'is-list')}
        navigate={(href) => { window.location.hash = href.slice(1); }}
        nav={[
          { key: 'feeds', node: <InSidebar>{(close) => <FeedTree feeds={feeds} filter={shown} onChoose={(f) => { close(); choose(f); }} />}</InSidebar> },
          { key: 'kept', node: <InSidebar>{(close) => <KeptRows feeds={feeds} filter={shown} onChoose={(f) => { close(); choose(f); }} />}</InSidebar> },
        ]}
        account={me ? { name: me.username, signOut, profile: { label: 'Your account', href: '#settings/profile', current: view === 'settings' && isYours(section), onClick: () => go2('settings', 'profile') } } : undefined}
        settings={{ label: 'Settings', icon: 'settings', href: '#settings', current: (view === 'settings' && !isYours(section)) || view === 'log', onClick: () => go2('settings') }}
        bar={[
          { label: 'Feeds', icon: 'feeds', href: '#feeds', current: view === 'feeds', onClick: () => go2('feeds') },
          { label: 'Articles', icon: 'paper', href: '#', current: onList, onClick: () => { closeSearch(); go2('list'); } },
          { label: 'Settings', icon: 'settings', href: '#settings', current: view === 'settings' || view === 'log', onClick: () => go2('settings') },
        ]}
        iconsOnly
        aside={feedback.enabled ? <button type="button" className="dl-nav" onClick={feedback.open}><Icon name="chat" />Feedback</button> : undefined}
      >
        {!online && <Note tone="warn" role="status">You are offline. You see what was already loaded; votes and saves need a connection.</Note>}
        {page}
      </Shell>
      {!(onList && twoPanes) && reader}
      {showShortcuts && <ShortcutsOverlay onClose={() => setShowShortcuts(false)} />}
      {showPalette && <CommandPalette commands={commands} onClose={() => setShowPalette(false)} />}
    </>
  );
}

/** Content of our own in the sidebar has to close it itself on tablets. */
function InSidebar({ children }: { children: (close: () => void) => React.ReactNode }) {
  return children(useShell().closeSidebar);
}
