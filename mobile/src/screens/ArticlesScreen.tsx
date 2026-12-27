import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Article } from '@shared/api';

import { ArticleList } from '../components/ArticleList';
import { ReaderPager } from '../components/ReaderPager';
import { Empty, Field, Icon, IconButton, PageHead, useDs, useLayout } from '../ds';
import { headerTitle, selectionCount } from '../listFilter';
import { useNews } from '../news';

/** The open list: a page on phones, with the article beside it on an iPad. */
export function ArticlesScreen() {
  const { phone, sidebar, width, top, bottom } = useLayout();
  const { openId, setOpenId } = useNews();
  if (phone) return <Column />;
  return (
    <View style={styles.split}>
      <View style={{ width: sidebar ? 380 : Math.min(380, width * 0.46) }}><Column /></View>
      <View style={[styles.article, { paddingTop: top + 8, paddingBottom: Math.max(bottom, 16) }]}>
        {openId !== null ? <ReaderPager articleId={openId} onGo={setOpenId} onClose={() => setOpenId(null)} /> : (
          <View style={styles.nothing}><Empty icon="paper" title="Pick an article">It opens here.</Empty></View>
        )}
      </View>
    </View>
  );
}

function Column() {
  const { colors, radius, type } = useDs();
  const { phone, top } = useLayout();
  const router = useRouter();
  const news = useNews();
  const [searching, setSearching] = useState(false);
  const { admin, list, found, query, searchText, setSearchText, selection, feeds, openId, refreshing } = news;
  // Another list was picked: the search is over.
  useEffect(() => setSearching(false), [selection]);
  // Until something is typed the list it searches from stays.
  const answer = searching && !!query;
  const open = (a: Article) => (phone ? router.push(`/article/${a.id}`) : news.setOpenId(a.id));
  const toggleSearch = () => { setSearchText(''); setSearching(!searching); };

  const buttons = (
    <>
      <IconButton icon="search" label="Search" selected={searching} onPress={toggleSearch} />
      {admin && <IconButton icon="refresh" label={refreshing ? 'Getting new articles' : 'Get new articles'} busy={refreshing} disabled={refreshing} onPress={() => void news.refresh()} />}
      <IconButton icon="allread" label="Mark all read" disabled={answer || selection.base.kind === 'read' || list.articles.length === 0} onPress={() => void news.markAllRead()} />
    </>
  );
  return (
    <View style={[styles.column, { paddingTop: top + 8 }]}>
      <View style={styles.head}>
        <PageHead title={answer ? 'Search' : headerTitle(selection, feeds)} count={answer ? null : selectionCount(selection, feeds)}
                  lead={phone && <Image source={require('../../assets/mark.png')} style={styles.mark} accessible={false} />}
                  onTitlePress={phone && !answer ? () => router.navigate('/feeds') : undefined} titleHint="Shows the feeds">
          {phone && buttons}
        </PageHead>
        {!phone && <View style={styles.buttons}>{buttons}</View>}
        {searching && (
          <Field ariaLabel="Search articles" placeholder="Search articles" autoFocus value={searchText} onChangeText={setSearchText} autoCorrect={false} autoCapitalize="none" returnKeyType="search"
                 trailing={<IconButton icon="close" label="Close search" onPress={toggleSearch} />} />
        )}
        {selection.topic && !searching && (
          <Pressable accessibilityRole="button" accessibilityLabel={`Stop showing only ${selection.topic}`} onPress={() => news.choose(selection.base)}
                     style={[styles.topic, { backgroundColor: colors.accentSoft, borderRadius: radius.control }]}>
            <Text style={[type.phoneLabel, { color: colors.accentText }]}>{`Only ${selection.topic}`}</Text>
            <Icon name="close" color={colors.accentText} size={18} />
          </Pressable>
        )}
      </View>
      <ArticleList list={answer ? found : list} actions={news.actions} feedName={news.feedName} openId={phone ? null : openId} query={answer ? query : ''}
                   onOpen={open} onDismiss={news.dismiss} onTopic={(topic) => news.choose(selection.base, topic)} onRefresh={answer ? found.refresh : news.reload}
                   onScrolled={answer ? undefined : news.listScrolled} onNewArticles={news.newArticles && !answer ? news.reload : undefined} />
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
