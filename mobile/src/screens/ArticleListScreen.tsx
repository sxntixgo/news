import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Article, FeedList } from '@shared/api';

import { ArticleRow } from '../components/ArticleRow';
import { Banner } from '../components/Banner';
import { Drawer } from '../components/Drawer';
import { SingleStory } from '../components/SingleStory';
import { SwipeableRow } from '../components/SwipeableRow';
import { useArticleActions } from '../hooks/useArticleActions';
import { useArticles } from '../hooks/useArticles';
import { describeError, isAuthFailure } from '../errors';
import {
  ALL_FEEDS,
  headerTitle,
  selectionQuery,
  type BaseSelection,
  type Selection,
} from '../listFilter';
import { cardLayout, type Sort, usePreferences } from '../preferences';
import { useSession } from '../session';
import type { AppColors } from '../theme';
import { font, radius, space, useColors } from '../theme';
import { AdminScreen } from './AdminScreen';
import { ManageFeedsScreen } from './ManageFeedsScreen';
import { ProfileScreen } from './ProfileScreen';
import { ReaderScreen } from './ReaderScreen';

export function ArticleListScreen() {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  // The list's 7px gap is the FlatList's separator; compact changes the card, not
  // it. One source for both numbers so the ≥3:1 ratio cannot drift apart here.
  const prefs = usePreferences();
  const listGap = cardLayout(prefs).listGap;
  const insets = useSafeAreaInsets();
  const { client, me, signOut } = useSession();

  /* The header's three actions and the drawer's sort, exactly as the web keeps
     them: sort is state, the field debounces into a query, nothing here outlives
     the screen. `selection` is which list is open plus an optional topic layer —
     choosing in the drawer replaces it wholesale (the topic dies with the old
     choice), tapping a card's topic only adds the layer. */
  const [sort, setSort] = useState<Sort>('date');
  const [selection, setSelection] = useState<Selection>(ALL_FEEDS);
  const list = useArticles(client, { sort, selection });
  const actions = useArticleActions(client, list.merge);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [storyOpen, setStoryOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [text, setText] = useState('');
  /** The trimmed text the list is actually showing (250ms behind the field). */
  const [query, setQuery] = useState('');
  const [polling, setPolling] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  /* The feeds once, like the web loads them at sign-in: unread for the header's
     count and names for each card's source line. */
  const [feeds, setFeeds] = useState<FeedList | null>(null);
  const loadFeeds = useCallback(() => {
    client.feeds().then(setFeeds).catch(() => undefined);
  }, [client]);
  useEffect(loadFeeds, [loadFeeds]);

  const feedNames = useMemo(
    () => new Map((feeds?.feeds ?? []).map((f) => [f.id, f.title])),
    [feeds],
  );

  /* Debounced: a request per keystroke would hammer full-text search for
     results nobody reads. */
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);

  // Reload page one whenever the view of it changes — a second page stitched
  // onto a list ordered differently is not a list. The mount already fetched
  // with these options, so the first pass of this effect is skipped.
  const configured = useRef(false);
  useEffect(() => {
    if (!configured.current) {
      configured.current = true;
      return;
    }
    list.configure({ sort, search: query || undefined, selection });
    // `configure` is stable (its `load` is keyed to the client alone), so this
    // fires on a sort, query or selection change and nothing else.
  }, [sort, query, selection]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Refresh is the interesting one: POST /poll returns immediately because the
     work runs in the background, so the button would look inert for minutes. It
     polls /status instead and only settles once last_pipeline_run_at advances. */
  async function refresh() {
    setPolling(true);
    try {
      const before = (await client.status()).last_pipeline_run_at;
      await client.poll();
      const deadline = Date.now() + 5 * 60 * 1000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 3000));
        const now = (await client.status()).last_pipeline_run_at;
        if (now && now !== before) {
          list.refresh();
          loadFeeds();
          break;
        }
      }
    } catch (e: unknown) {
      // The button settles either way; a failed poll is visible in the list.
      if (!isAuthFailure(e)) setActionError(describeError(e));
    } finally {
      setPolling(false);
    }
  }

  async function markAllRead() {
    try {
      // The open list, exactly like the web (feed / folder / saved / hidden + topic): `{}` marked
      // only the main list, so Hidden kept its articles while the counts said otherwise.
      await client.dismissAll(selectionQuery(selection, {}));
      list.refresh();
      loadFeeds();
    } catch (e: unknown) {
      if (!isAuthFailure(e)) setActionError(describeError(e));
    }
  }

  /* Opening a screen from the drawer and leaving the menu slid in behind it is
     how a reader ends up tapping a control they cannot see. */
  const openScreen = useCallback((open: () => void) => {
    setDrawerOpen(false);
    open();
  }, []);

  /* Choosing in the drawer replaces the selection wholesale — the web's App.tsx
     drops the topic with the old choice ("the header and the list must agree") —
     and closes the menu; a search that outlived the list it filtered is the same
     lie. The configure effect reloads page one off the new selection. */
  const choose = useCallback((base: BaseSelection) => {
    setSelection({ base });
    setText('');
    setQuery('');
    setDrawerOpen(false);
  }, []);

  /* Tapping a card's topic layers it onto whatever is showing — the web's
     `setTopic`, which also empties the search field so the two filters cannot
     combine into an empty screen nobody can explain. */
  const filterTopic = useCallback((topic: string) => {
    setSelection((prev) => ({ ...prev, topic }));
    setText('');
    setQuery('');
  }, []);

  const [openId, setOpenId] = useState<number | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [feedsOpen, setFeedsOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);

  /* Left-swipe dismissal. Not part of `useArticleActions`: a save or vote edits
     the row in place, a dismissal moves it to another list — same call and
     merge the web's swipe handler makes (`api.dismiss` then update). */
  const dismiss = useCallback(
    (item: Article) => {
      client
        .dismiss(item.id)
        .then((updated) => list.merge(item.id, updated))
        .catch((e: unknown) => {
          if (!isAuthFailure(e)) setActionError(describeError(e));
        });
    },
    [client, list],
  );

  const renderItem = useCallback(
    ({ item }: { item: Article }) => (
      // The web's swipe bindings, same thresholds from `swipe.ts`: right is a
      // like, left dismisses — through the same paths the word-buttons use, so
      // a swiped card moves exactly as a tapped one.
      <SwipeableRow
        onLike={() => void actions.run(item, 'like')}
        onDismiss={() => dismiss(item)}
      >
        <ArticleRow
          article={item}
          actions={actions}
          onOpen={(a) => setOpenId(a.id)}
          feedName={item.feed_id === null ? undefined : feedNames.get(item.feed_id)}
          onTopic={filterTopic}
        />
      </SwipeableRow>
    ),
    [actions, feedNames, filterTopic, dismiss],
  );

  const unread = feeds?.unread ?? 0;

  return (
    <View style={styles.container}>
      {/* One header, not two: the hamburger, what is being read, and the three
          words that act on it — the web's `.app-header` at phone width. */}
      <View style={[styles.header, { paddingTop: insets.top + space.sm }]}>
        <View style={styles.headerRow}>
          <View style={styles.headerTitle}>
            <Pressable
              onPress={() => setDrawerOpen((v) => !v)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Open menu"
              accessibilityState={{ expanded: drawerOpen }}
              style={({ pressed }) => [styles.toggle, pressed && styles.togglePressed]}
            >
              {/* The web's `.drawer-toggle` is two 18×1.5px bars 4px apart; the
                  same bars as boxes, because a glyph is a font's opinion. */}
              <View style={styles.bar} />
              <View style={styles.bar} />
            </Pressable>
            <Text style={styles.name} numberOfLines={1}>
              {headerTitle(selection, feeds)}
            </Text>
            <Text style={styles.unread}>{unread}</Text>
          </View>

          <View style={styles.headerActions}>
            {/* The admin areas are the server's to refuse; offering a plain
                reader a button that answers 403 is only noise. */}
            {me.role === 'admin' ? (
              <Pressable
                onPress={() => void refresh()}
                disabled={polling}
                hitSlop={8}
                accessibilityRole="button"
                style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
              >
                <Text style={[styles.actionLabel, polling && styles.actionDimmed]}>
                  {polling ? 'Refreshing…' : 'Refresh'}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => void markAllRead()}
              hitSlop={8}
              accessibilityRole="button"
              style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
            >
              <Text style={styles.actionLabel}>Mark all read</Text>
            </Pressable>
            {/* The field is behind the button at phone width there too: squeezed
                into what was left it showed two characters. */}
            <Pressable
              onPress={() => setSearchOpen((v) => !v)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityState={{ expanded: searchOpen }}
              style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
            >
              <Text style={[styles.actionLabel, styles.labelInk]}>Search</Text>
            </Pressable>
          </View>
        </View>

        {searchOpen ? (
          <TextInput
            // The web focuses the field as it opens it; two taps to search where
            // one was before is a regression nobody would accept.
            autoFocus
            value={text}
            onChangeText={setText}
            placeholder="Filter articles…"
            placeholderTextColor={c.inkMuted}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            style={styles.search}
          />
        ) : null}

        {/* A topic filter survives every reload and changes what "0 unread"
            means, so it stays on screen while it is active — the web shows it
            under the header too; tapping × is the only way out besides picking
            a new list in the drawer. */}
        {selection.topic ? (
          <View style={styles.topicRow}>
            <Pressable
              onPress={() => setSelection((prev) => ({ ...prev, topic: undefined }))}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`Remove topic filter ${selection.topic}`}
              style={({ pressed }) => [styles.topicChip, pressed && styles.topicPressed]}
            >
              <Text style={styles.topicText}>{`topic · ${selection.topic}`}</Text>
              <Text style={styles.topicClear}>{'×'}</Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      {list.error ? <Banner message={list.error} onDismiss={list.clearError} /> : null}
      {actions.error ? <Banner message={actions.error} onDismiss={actions.clearError} /> : null}
      {actionError ? <Banner message={actionError} onDismiss={() => setActionError(null)} /> : null}

      {list.loading ? (
        <ActivityIndicator style={styles.spinner} color={c.accent} />
      ) : (
        <FlatList
          data={list.articles}
          keyExtractor={(a) => String(a.id)}
          renderItem={renderItem}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} />}
          // `next_offset` is exact, so paging is simply "ask for the next one".
          onEndReached={list.loadMore}
          onEndReachedThreshold={0.6}
          ItemSeparatorComponent={() => <View style={{ height: listGap }} />}
          ListEmptyComponent={<Text style={styles.empty}>Nothing to read. Pull down to check again.</Text>}
          ListFooterComponent={
            list.loadingMore ? (
              <ActivityIndicator style={styles.footer} color={c.accent} />
            ) : list.atEnd && list.articles.length > 0 ? (
              <Text style={styles.footerText}>That is everything.</Text>
            ) : undefined
          }
          contentContainerStyle={list.articles.length === 0 ? styles.emptyContainer : undefined}
        />
      )}

      {/* The menu: the feed lists, the display preferences, the sort, and
          everything that used to be links in this header. */}
      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        username={me.username}
        unread={unread}
        admin={me.role === 'admin'}
        sort={sort}
        feeds={feeds}
        selection={selection}
        onSelect={choose}
        onSingleStory={() => openScreen(() => setStoryOpen(true))}
        onSort={(next) => {
          setSort(next);
          // The web reloads through state alone; here the segmented control also
          // has to give the list back, and a reader choosing Sort came for that.
          setDrawerOpen(false);
        }}
        onOpenProfile={() => openScreen(() => setProfileOpen(true))}
        onManageFeeds={() => openScreen(() => setFeedsOpen(true))}
        onOpenAdmin={me.role === 'admin' ? () => openScreen(() => setAdminOpen(true)) : undefined}
        onSignOut={signOut}
      />

      <Modal
        visible={openId !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setOpenId(null)}
      >
        {openId !== null ? (
          <ReaderScreen
            articleId={openId}
            onClose={() => setOpenId(null)}
            onArticleChanged={list.merge}
          />
        ) : null}
      </Modal>

      <Modal
        visible={storyOpen}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setStoryOpen(false)}
      >
        {storyOpen ? (
          // The triage mode reads the same loaded list one story at a time; it
          // gets no data of its own, so a vote here moves the row the reader
          // will pull back to. `fullScreen` because the shell is permanently
          // dark in both themes — a pageSheet would float it on white.
          <SingleStory
            articles={list.articles}
            feedName={(a) => (a.feed_id === null ? undefined : feedNames.get(a.feed_id))}
            onVote={(a, value) => void actions.run(a, value === 1 ? 'like' : 'dislike')}
            onOpen={(a) => setOpenId(a.id)}
            onExit={() => setStoryOpen(false)}
          />
        ) : null}
      </Modal>

      <Modal
        visible={profileOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setProfileOpen(false)}
      >
        {profileOpen ? <ProfileScreen onClose={() => setProfileOpen(false)} /> : null}
      </Modal>

      <Modal
        visible={feedsOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setFeedsOpen(false)}
      >
        {feedsOpen ? <ManageFeedsScreen onClose={() => setFeedsOpen(false)} /> : null}
      </Modal>

      <Modal
        visible={adminOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setAdminOpen(false)}
      >
        {adminOpen ? <AdminScreen onClose={() => setAdminOpen(false)} /> : null}
      </Modal>
    </View>
  );
}

function makeStyles(c: AppColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.bg },

    // `.app-header`: opaque (the list scrolls under it), a hairline below.
    header: {
      gap: space.lg,
      paddingHorizontal: 20,
      paddingBottom: 16,
      borderBottomColor: c.hairline,
      borderBottomWidth: StyleSheet.hairlineWidth,
      backgroundColor: c.bg,
    },
    headerRow: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
    // The flexible half of the row: name and count share what the actions leave.
    headerTitle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm },
    toggle: {
      width: 40,
      height: 40,
      marginLeft: -7,
      justifyContent: 'center',
      alignItems: 'center',
      gap: 4,
      borderRadius: 6,
    },
    togglePressed: { backgroundColor: c.surface2 },
    // `width: 18px; height: 1.5px` — two of them, no third: three bars read as a
    // list icon and this is a menu.
    bar: { width: 18, height: 1.5, backgroundColor: c.ink },

    name: { fontSize: 17, fontWeight: '600', letterSpacing: -0.2, color: c.ink, flexShrink: 1 },
    unread: { fontSize: 12, fontWeight: '400', color: c.inkMeta },

    // The fixed half of the row: labels shrink to nothing useful — a word at its
    // wrap width is a word on two lines.
    headerActions: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 0 },
    action: { paddingVertical: 6 },
    actionPressed: { opacity: 0.6 },
    actionLabel: { fontSize: 13, color: c.inkMuted },
    actionDimmed: { opacity: 0.5 },
    labelInk: { color: c.ink },

    // `.search-input`: an underline, not a box; its own row when open.
    search: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.hairlineStrong,
      paddingVertical: 9,
      fontSize: 13,
      color: c.ink,
    },

    // The active topic filter: a pill on the header's own ground, quiet enough
    // to read as state and not an action, with × big enough to hit.
    topicRow: { flexDirection: 'row' },
    topicChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingVertical: 5,
      paddingHorizontal: 10,
      borderRadius: radius.pill,
      backgroundColor: c.surface2,
    },
    topicPressed: { opacity: 0.6 },
    topicText: { fontSize: 12, color: c.inkSecondary },
    topicClear: { fontSize: 14, lineHeight: 16, color: c.inkMuted },

    spinner: { marginTop: space.xl },
    empty: { color: c.inkMuted, fontSize: font.body, textAlign: 'center' },
    emptyContainer: { flexGrow: 1, justifyContent: 'center', padding: space.xl },
    footer: { marginVertical: space.lg },
    footerText: {
      color: c.inkMuted,
      fontSize: font.tiny,
      textAlign: 'center',
      marginVertical: space.lg,
    },
  });
}
