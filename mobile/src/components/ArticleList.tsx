import { useCallback, type ReactElement } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';

import type { Article } from '@shared/api';

import { Button, Card, cardShadow, Empty, Loading, Note, useDs, useLayout } from '../ds';
import type { ArticleActions } from '../hooks/useArticleActions';
import type { ArticleListState } from '../hooks/useArticles';
import { ArticleRow } from './ArticleRow';
import { SwipeRow } from './SwipeRow';

/** The reading list, all in one card. */
export function ArticleList({ list, actions, feedName, openId, query, onOpen, onDismiss, onTopic, onRefresh }: {
  list: ArticleListState;
  actions: ArticleActions;
  feedName: (article: Article) => string | undefined;
  openId: number | null;
  /** What was searched for, when the list is the answer to a search. */
  query: string;
  onOpen: (article: Article) => void;
  onDismiss: (article: Article) => void;
  onTopic: (topic: string) => void;
  onRefresh: () => void;
}) {
  const ds = useDs();
  const { colors, radius, type } = ds;
  const { bottom } = useLayout();
  const { articles } = list;
  const last = articles.length - 1;

  const renderItem = useCallback(({ item, index }: { item: Article; index: number }) => (
    <SwipeRow onLike={() => actions.run(item, 'like')} onDismiss={() => onDismiss(item)} first={index === 0} last={index === last}>
      <ArticleRow article={item} actions={actions} feedName={feedName(item)} current={item.id === openId} last={index === last}
                  onOpen={onOpen} onDismiss={onDismiss} onTopic={onTopic} />
    </SwipeRow>
  ), [actions, feedName, openId, last, onOpen, onDismiss, onTopic]);

  let instead: ReactElement | null = null;
  if (list.loading) instead = <Card><Loading rows={9} height={24} /></Card>;
  else if (articles.length === 0) {
    instead = (
      <Card>
        {list.error ? <Note tone="error" title="Could not load the articles." action={<Button onPress={onRefresh}>Try again</Button>}>{list.error}</Note>
          : query ? <Empty icon="search" title="Nothing found">{`No article matches "${query}".`}</Empty>
          : <Empty icon="paper" title="Nothing to read">New articles show up here. Pull down to check again.</Empty>}
      </Card>
    );
  }

  return (
    <FlatList
      data={instead ? [] : articles}
      keyExtractor={(a) => String(a.id)}
      renderItem={renderItem}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={onRefresh} tintColor={colors.textMuted} />}
      onEndReached={list.loadMore}
      onEndReachedThreshold={0.6}
      ListHeaderComponent={list.keptAt === null ? undefined : (
        <View style={styles.kept}>
          <Note tone="warn" title="Can't reach your server" action={<Button onPress={onRefresh}>Try again</Button>}>
            {`These articles arrived ${new Date(list.keptAt).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' })}.`}
          </Note>
        </View>
      )}
      ListEmptyComponent={instead ?? undefined}
      ListFooterComponent={
        instead ? undefined : (
          <View style={styles.footer}>
            {list.loadingMore ? <ActivityIndicator color={colors.textMuted} />
              : list.error ? <Note tone="error" title="Could not load more." action={<Button onPress={list.loadMore}>Try again</Button>}>{list.error}</Note>
              : list.atEnd ? <Text style={[type.phoneSmall, { color: colors.textMuted }]}>That is everything.</Text> : null}
          </View>
        )
      }
      ListFooterComponentStyle={styles.under}
      style={styles.list}
      contentContainerStyle={[
        styles.content,
        { marginBottom: bottom + 24 },
        !instead && [cardShadow(ds), { backgroundColor: colors.surface, borderRadius: radius.card }],
      ]}
    />
  );
}

const styles = StyleSheet.create({
  list: { flex: 1 },
  content: { marginHorizontal: 12, marginTop: 6 },
  kept: { padding: 12 },
  under: { minHeight: 52 },
  footer: { alignItems: 'center', justifyContent: 'center', padding: 14 },
});
