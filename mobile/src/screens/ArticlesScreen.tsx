import { Redirect, useRouter } from 'expo-router';
import { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Article } from '@shared/api';

import { ArticleList } from '../components/ArticleList';
import { Reader } from '../components/Reader';
import { Empty, Field, Icon, IconButton, PageHead, useDs, useLayout } from '../ds';
import { headerTitle, selectionCount } from '../listFilter';
import { useNews } from '../news';

/** The open list: a page on phones, with the article beside it on an iPad. */
export function ArticlesScreen() {
  const { phone, sidebar, width, top, bottom } = useLayout();
  const { openId, setOpenId } = useNews();
  const [searching, setSearching] = useState(false);
  if (phone) return <Column />;
  return (
    <View style={styles.split}>
      <View style={{ width: sidebar ? 380 : Math.min(380, width * 0.46) }}><Column searching={searching} onSearching={setSearching} /></View>
      <View style={[styles.article, { paddingTop: top + 8, paddingBottom: Math.max(bottom, 16) }]}>
        {openId !== null ? <Reader key={openId} articleId={openId} onClose={() => setOpenId(null)} /> : (
          <View style={styles.nothing}><Empty icon="paper" title="Pick an article">It opens here.</Empty></View>
        )}
      </View>
    </View>
  );
}

/** A tab of its own on phones; an iPad searches above the list. */
export function SearchScreen() {
  return useLayout().phone ? <Column searching /> : <Redirect href="/" />;
}

function Column({ searching = false, onSearching }: { searching?: boolean; onSearching?: (searching: boolean) => void }) {
  const { colors, radius, type } = useDs();
  const { phone, top } = useLayout();
  const router = useRouter();
  const news = useNews();
  const { admin, list, found, query, searchText, setSearchText, selection, feeds, openId, refreshing } = news;
  // Until something is typed an iPad keeps showing the list it searches from.
  const answer = searching && (phone || !!query);
  const open = (a: Article) => (phone ? router.push(`/article/${a.id}`) : news.setOpenId(a.id));
  const toggleSearch = () => { setSearchText(''); onSearching?.(!searching); };

  const buttons = (
    <>
      {onSearching && <IconButton icon="search" label="Search" selected={searching} onPress={toggleSearch} />}
      {admin && <IconButton icon="refresh" label={refreshing ? 'Getting new articles' : 'Get new articles'} busy={refreshing} disabled={refreshing} onPress={() => void news.refresh()} />}
      <IconButton icon="settings" label="View settings" onPress={() => router.push('/feeds/settings/view', { withAnchor: true })} />
      <IconButton icon="allread" label="Mark all read" disabled={answer || list.articles.length === 0} onPress={() => void news.markAllRead()} />
    </>
  );
  return (
    <View style={[styles.column, { paddingTop: top + 8 }]}>
      <View style={styles.head}>
        <PageHead title={answer ? 'Search' : headerTitle(selection, feeds)} count={answer ? null : selectionCount(selection, feeds)}
                  lead={phone && <Image source={require('../../assets/mark.png')} style={styles.mark} accessible={false} />}>
          {phone && !searching && buttons}
        </PageHead>
        {!phone && <View style={styles.buttons}>{buttons}</View>}
        {searching && (
          <Field ariaLabel="Search articles" placeholder="Search articles" autoFocus={!phone} value={searchText} onChangeText={setSearchText} autoCorrect={false} autoCapitalize="none" returnKeyType="search"
                 trailing={(!phone || !!searchText) && <IconButton icon="close" label={phone ? 'Clear search' : 'Close search'} onPress={toggleSearch} />} />
        )}
        {selection.topic && !searching && (
          <Pressable accessibilityRole="button" accessibilityLabel={`Stop showing only ${selection.topic}`} onPress={() => news.choose(selection.base)}
                     style={[styles.topic, { backgroundColor: colors.accentSoft, borderRadius: radius.control }]}>
            <Text style={[type.phoneLabel, { color: colors.accentText }]}>{`Only ${selection.topic}`}</Text>
            <Icon name="close" color={colors.accentText} size={18} />
          </Pressable>
        )}
      </View>
      {answer && !query ? <Empty icon="search" title="Search all your articles">Titles, summaries and full texts.</Empty> : (
        <ArticleList list={answer ? found : list} actions={news.actions} feedName={news.feedName} openId={phone ? null : openId} query={answer ? query : ''}
                     onOpen={open} onDismiss={news.dismiss} onTopic={(topic) => news.choose(selection.base, topic)} onRefresh={answer ? found.refresh : news.reload} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  column: { flex: 1 },
  head: { paddingHorizontal: 16, paddingBottom: 6, gap: 10 },
  buttons: { flexDirection: 'row', gap: 4, marginTop: -6 },
  mark: { width: 34, height: 34, borderRadius: 9 },
  topic: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 8, minHeight: 44, paddingHorizontal: 14 },
  split: { flex: 1, flexDirection: 'row' },
  article: { flex: 1, minWidth: 0, paddingRight: 16, paddingLeft: 4 },
  nothing: { flex: 1, justifyContent: 'center' },
});
