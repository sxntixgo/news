import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Image, Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Article, FeedList } from '@shared/api';

import { plural } from '../article';
import { ArticleList } from '../components/ArticleList';
import { FeedTree, KeptRows, NavRow } from '../components/FeedTree';
import { PhoneBar, type BarItem } from '../components/PhoneBar';
import { Reader } from '../components/Reader';
import { Sidebar, SidebarPanel, type Place } from '../components/Sidebar';
import { SingleStory } from '../components/SingleStory';
import { Button, Card, Empty, Field, Icon, IconButton, layoutOf, MenuContext, Page, PageHead, Toasts, useDs, useToast } from '../ds';
import { describeError, isAuthFailure } from '../errors';
import { useArticleActions } from '../hooks/useArticleActions';
import { useArticles } from '../hooks/useArticles';
import { useRefresh } from '../hooks/useRefresh';
import { ALL_FEEDS, headerTitle, selectionCount, selectionQuery, type BaseSelection, type Selection } from '../listFilter';
import type { Sort } from '../preferences';
import { useSession } from '../session';
import { InsightsScreen } from './InsightsScreen';
import { SettingsScreen, type SettingsPage } from './SettingsScreen';

/** `feeds` is only on phones: wider screens have the sidebar. */
type Route = { place: Place | 'feeds'; settings?: SettingsPage | null };

/** The signed-in app: which page is open, and what surrounds it on a phone and on an iPad. */
export function MainScreen() {
  const { colors, radius, type } = useDs();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { phone, sidebar } = layoutOf(width, height);
  const { client, me } = useSession();
  const admin = me.role === 'admin';
  const toast = useToast();

  const [route, setRoute] = useState<Route>({ place: 'list' });
  const [menuOpen, setMenuOpen] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);

  const [sort, setSort] = useState<Sort>('date');
  const [selection, setSelection] = useState<Selection>(ALL_FEEDS);
  const [searchOpen, setSearchOpen] = useState(false);
  const [text, setText] = useState('');
  /** What the list shows: the field, 250 ms later, or every key would be a full search. */
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);

  const list = useArticles(client, { sort, selection });
  const actions = useArticleActions(client, list.merge);
  const { configure, merge, refresh: reloadList } = list;
  // The first load already has these options.
  const configured = useRef(false);
  useEffect(() => {
    if (configured.current) configure({ sort, search: query || undefined, selection });
    configured.current = true;
  }, [sort, query, selection, configure]);

  const [feeds, setFeeds] = useState<FeedList | null>(null);
  const loadFeeds = useCallback(() => { client.feeds().then(setFeeds).catch(() => undefined); }, [client]);
  useEffect(loadFeeds, [loadFeeds]);
  const names = useMemo(() => new Map((feeds?.feeds ?? []).map((f) => [f.id, f.title])), [feeds]);
  const feedName = useCallback((a: Article) => (a.feed_id === null ? undefined : names.get(a.feed_id)), [names]);

  const reload = useCallback(() => { reloadList(); loadFeeds(); }, [reloadList, loadFeeds]);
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

  const closeSearch = useCallback(() => { setSearchOpen(false); setText(''); setQuery(''); }, []);
  /** Another list starts clean: no topic, no search, no article from the old one. */
  const choose = useCallback((base: BaseSelection) => {
    setSelection({ base });
    closeSearch();
    setOpenId(null);
    setMenuOpen(false);
    setRoute({ place: 'list' });
  }, [closeSearch]);
  const showTopic = useCallback((topic: string) => { setSelection((s) => ({ ...s, topic })); closeSearch(); }, [closeSearch]);
  const open = useCallback((a: Article) => setOpenId(a.id), []);
  const closeArticle = useCallback(() => setOpenId(null), []);
  const go = useCallback((place: Route['place'], settings: SettingsPage | null = null) => {
    setMenuOpen(false);
    if (place !== 'list') setOpenId(null);
    setRoute({ place, settings });
  }, []);
  const toggleSearch = () => { if (searchOpen) closeSearch(); else setSearchOpen(true); };

  // Android's back button, one step at a time.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (route.place === 'list') return false;
      if (route.settings && phone) go('settings');
      else go(phone && (route.place === 'settings' || route.place === 'stats') ? 'feeds' : 'list');
      return true;
    });
    return () => sub.remove();
  }, [route, phone, go]);

  const barBottom = insets.bottom > 0 ? Math.max(insets.bottom - 10, 12) : 16;
  const covered = barBottom + 62;
  // Turned to landscape or widened, the phone's Feeds page is the sidebar.
  const place: Place | 'feeds' = route.place === 'feeds' && !phone ? 'list' : route.place;

  const allRead: BarItem = {
    // It marks the open list, not the answer to a search, so it rests while searching.
    icon: 'allread', label: 'Mark all read', disabled: !!query || list.articles.length === 0, onPress: () => void markAllRead(),
  };
  const reader = openId !== null && {
    articleId: openId,
    listed: list.articles.find((a) => a.id === openId),
    feedName,
    onClose: closeArticle,
    onArticleChanged: merge,
  };
  // The one-at-a-time page has no room beside it, so there an article is a sheet on an iPad too.
  const asSheet = phone || place === 'one';

  const listColumn = (
    <View style={[styles.column, { paddingTop: insets.top + 8 }]}>
      <View style={styles.head}>
        <PageHead title={query ? 'Search' : headerTitle(selection, feeds)} count={query ? null : selectionCount(selection, feeds)}
                  lead={phone && <Image source={require('../../assets/mark.png')} style={styles.mark} accessible={false} />}>
          {phone && admin && <IconButton icon="refresh" label={refreshing ? 'Getting new articles' : 'Get new articles'} busy={refreshing} disabled={refreshing} onPress={() => void refresh()} />}
          {phone && <IconButton icon="settings" label="View settings" onPress={() => go('settings', 'view')} />}
        </PageHead>
        {searchOpen && (
          <Field ariaLabel="Search articles" placeholder="Search articles" autoFocus value={text} onChangeText={setText} autoCorrect={false} autoCapitalize="none" returnKeyType="search"
                 trailing={<IconButton icon="close" label="Close search" onPress={closeSearch} />} />
        )}
        {selection.topic && (
          <Pressable accessibilityRole="button" accessibilityLabel={`Stop showing only ${selection.topic}`} onPress={() => setSelection(({ base }) => ({ base }))}
                     style={[styles.topic, { backgroundColor: colors.accentSoft, borderRadius: radius.control }]}>
            <Text style={[type.phoneLabel, { color: colors.accentText }]}>{`Only ${selection.topic}`}</Text>
            <Icon name="close" color={colors.accentText} size={18} />
          </Pressable>
        )}
      </View>
      <ArticleList list={list} actions={actions} feedName={feedName} openId={phone ? null : openId} query={query} bottom={covered}
                   onOpen={open} onDismiss={dismiss} onTopic={showTopic} onRefresh={reload} />
      {!phone && (
        <PhoneBar bottom={barBottom} items={[]} actions={[
          { icon: 'search', label: 'Search', selected: searchOpen, onPress: toggleSearch },
          ...(admin ? [{ icon: 'refresh', label: refreshing ? 'Getting new articles' : 'Get new articles', busy: refreshing, onPress: () => void refresh() } as const] : []),
          { icon: 'settings', label: 'View settings', onPress: () => go('settings', 'view') },
          allRead,
        ]} />
      )}
    </View>
  );

  const pageRoom = { top: insets.top, bottom: phone ? covered : insets.bottom };
  const page = (
    <>
      {place === 'list' && (phone ? listColumn : (
        <View style={styles.split}>
          <View style={{ width: sidebar ? 380 : Math.min(380, width * 0.46) }}>{listColumn}</View>
          <View style={[styles.article, { paddingTop: insets.top + 8, paddingBottom: Math.max(insets.bottom, 16) }]}>
            {reader ? <Reader key={reader.articleId} {...reader} /> : (
              <View style={styles.nothing}><Empty icon="paper" title="Pick an article">It opens here.</Empty></View>
            )}
          </View>
        </View>
      ))}
      {place === 'feeds' && (
        <Page {...pageRoom}>
          <PageHead title="Feeds">{admin && <Button onPress={() => go('settings', 'feeds')} style={{ backgroundColor: colors.surface }} label="Edit feeds">Edit</Button>}</PageHead>
          <Card style={styles.nav}><FeedTree feeds={feeds} base={selection.base} onSelect={choose} /></Card>
          <Card style={styles.nav}><KeptRows feeds={feeds} base={selection.base} onSelect={choose} /></Card>
          <Card style={styles.nav}>
            {admin && <NavRow icon="bars" label="Your stats" onPress={() => go('stats')} />}
            <NavRow icon="settings" label="Settings" onPress={() => go('settings')} />
          </Card>
        </Page>
      )}
      {place === 'one' && <SingleStory articles={list.articles} actions={actions} feedName={feedName} onOpen={open} onExit={() => go('list')} onNearEnd={list.loadMore} />}
      {place === 'stats' && <InsightsScreen {...pageRoom} back={phone ? { label: 'Feeds', onPress: () => go('feeds') } : undefined} />}
      {place === 'settings' && (
        <SettingsScreen {...pageRoom} phone={phone} page={route.settings ?? null} sort={sort} onSort={setSort} onChanged={reload}
                        onOpen={(settings) => go('settings', settings)} onBack={() => go('feeds')} />
      )}
    </>
  );

  const nav = { feeds, admin, base: selection.base, place: place === 'feeds' ? 'list' : place, onSelect: choose, onGo: go };
  const on = (where: Route['place'][]) => where.includes(place);
  return (
    <View style={[styles.app, { backgroundColor: colors.ground }]}>
      {sidebar && <Sidebar {...nav} />}
      <MenuContext.Provider value={!phone && !sidebar ? () => setMenuOpen(true) : null}>
        <View style={styles.main}>
          {page}
          {phone && place !== 'one' && (
            <PhoneBar bottom={barBottom} actions={[allRead]} items={[
              { icon: 'paper', label: 'Articles', selected: on(['list']) && !searchOpen, onPress: () => { closeSearch(); go('list'); } },
              { icon: 'feeds', label: 'Feeds', selected: on(['feeds', 'settings', 'stats']), onPress: () => go('feeds') },
              { icon: 'search', label: 'Search', selected: on(['list']) && searchOpen, onPress: () => { go('list'); setSearchOpen(true); } },
              { icon: 'cards', label: 'One at a time', selected: false, onPress: () => go('one') },
            ]} />
          )}
          <Toasts bottom={covered + 12} />
        </View>
      </MenuContext.Provider>
      <SidebarPanel {...nav} open={menuOpen && !phone && !sidebar} onClose={() => setMenuOpen(false)} />
      <Modal visible={asSheet && !!reader} animationType="slide" presentationStyle="pageSheet" onRequestClose={closeArticle}
             supportedOrientations={['portrait', 'portrait-upside-down', 'landscape']}>
        {asSheet && reader && <Reader sheet {...reader} />}
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  app: { flex: 1, flexDirection: 'row' },
  main: { flex: 1, minWidth: 0 },
  column: { flex: 1 },
  head: { paddingHorizontal: 16, paddingBottom: 6, gap: 10 },
  mark: { width: 34, height: 34, borderRadius: 9 },
  topic: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 8, minHeight: 44, paddingHorizontal: 14 },
  split: { flex: 1, flexDirection: 'row' },
  article: { flex: 1, minWidth: 0, paddingRight: 16, paddingLeft: 4 },
  nothing: { flex: 1, justifyContent: 'center' },
  nav: { paddingHorizontal: 8, paddingVertical: 8 },
});
