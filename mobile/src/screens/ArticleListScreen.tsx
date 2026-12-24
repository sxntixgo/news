import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Article } from '@shared/api';

import { ArticleRow } from '../components/ArticleRow';
import { Banner } from '../components/Banner';
import { useArticleActions } from '../hooks/useArticleActions';
import { useArticles } from '../hooks/useArticles';
import { useSession } from '../session';
import type { AppColors } from '../theme';
import { font, space, useColors } from '../theme';
import { AdminScreen } from './AdminScreen';
import { ManageFeedsScreen } from './ManageFeedsScreen';
import { ProfileScreen } from './ProfileScreen';
import { ReaderScreen } from './ReaderScreen';

export function ArticleListScreen() {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { client, me, signOut } = useSession();
  const list = useArticles(client);
  const actions = useArticleActions(client, list.merge);
  const [openId, setOpenId] = useState<number | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [feedsOpen, setFeedsOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const insets = useSafeAreaInsets();

  const renderItem = useCallback(
    ({ item }: { item: Article }) => (
      <ArticleRow article={item} actions={actions} onOpen={(a) => setOpenId(a.id)} />
    ),
    [actions],
  );

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + space.sm }]}>
        <View>
          <Text style={styles.heading}>Better News</Text>
          <Text style={styles.who}>Signed in as {me.username}</Text>
        </View>
        <View style={styles.headerActions}>
          {/* Anyone signed in may look at the feeds; only an admin sees the
              editing controls inside (the server enforces the same rule). */}
          <Pressable onPress={() => setFeedsOpen(true)} hitSlop={10} accessibilityRole="button">
            <Text style={styles.link}>Feeds</Text>
          </Pressable>
          {/* Every signed-in reader has a profile; it is not an admin control. */}
          <Pressable onPress={() => setProfileOpen(true)} hitSlop={10} accessibilityRole="button">
            <Text style={styles.link}>Profile</Text>
          </Pressable>
          {/* The admin areas are the server's to refuse; hiding the entry is only
              so a plain reader is not offered a screen that answers 403. */}
          {me.role === 'admin' ? (
            <Pressable onPress={() => setAdminOpen(true)} hitSlop={10} accessibilityRole="button">
              <Text style={styles.link}>Admin</Text>
            </Pressable>
          ) : null}
          <Pressable onPress={signOut} hitSlop={10} accessibilityRole="button">
            <Text style={styles.link}>Sign out</Text>
          </Pressable>
        </View>
      </View>

      {list.error ? (
        <Banner message={list.error} onDismiss={list.clearError} />
      ) : null}
      {actions.error ? (
        <Banner message={actions.error} onDismiss={actions.clearError} />
      ) : null}

      {list.loading ? (
        <ActivityIndicator style={styles.spinner} color={c.accent} />
      ) : (
        <FlatList
          data={list.articles}
          keyExtractor={(a) => String(a.id)}
          renderItem={renderItem}
          refreshControl={
            <RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} />
          }
          // `next_offset` is exact, so paging is simply "ask for the next one".
          onEndReached={list.loadMore}
          onEndReachedThreshold={0.6}
          ListEmptyComponent={
            <Text style={styles.empty}>
              Nothing to read. Pull down to check again.
            </Text>
          }
          ListFooterComponent={
            list.loadingMore ? (
              <ActivityIndicator style={styles.footer} color={c.accent} />
            ) : list.atEnd && list.articles.length > 0 ? (
              <Text style={styles.footerText}>That is everything.</Text>
            ) : undefined
          }
          contentContainerStyle={
            list.articles.length === 0 ? styles.emptyContainer : undefined
          }
        />
      )}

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
    header: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      justifyContent: 'space-between',
      paddingHorizontal: space.lg,
      paddingBottom: space.md,
      borderBottomColor: c.hairline,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    heading: {
      fontSize: 22,
      fontWeight: '700',
      fontFamily: font.serif,
      color: c.ink,
    },
    who: { fontSize: font.tiny, color: c.inkMuted },
    headerActions: { flexDirection: 'row', gap: space.lg },
    link: { color: c.accent, fontSize: font.small },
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
