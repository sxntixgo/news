import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Article } from '@shared/api';

import { factsOf, matchOf } from '../article';
import { useDs, useReadingType } from '../ds';
import type { ArticleActions } from '../hooks/useArticleActions';
import { cardLayout, usePreferences } from '../preferences';
import { VoteButtons } from './VoteButtons';

/** One story in the list. Everything shown was decided by the server; the reader's choices only take parts away. */
export function ArticleRow({ article, actions, onOpen, onDismiss, feedName, onTopic, current, last }: {
  article: Article;
  actions: ArticleActions;
  onOpen: (article: Article) => void;
  /** What a swipe to the left does, for those who do not swipe. */
  onDismiss: (article: Article) => void;
  feedName?: string;
  onTopic: (topic: string) => void;
  /** Open beside the list. */
  current?: boolean;
  last?: boolean;
}) {
  const { colors, radius, type } = useDs();
  const reading = useReadingType();
  const prefs = usePreferences();
  const layout = cardLayout(prefs);
  const { read } = article.state;
  const match = layout.showScore ? matchOf(article) : undefined;
  const facts = factsOf(article, feedName);
  const topic = layout.showTag ? article.topics[0] : undefined;
  const photo = layout.showPhoto && article.thumbnail_url && (
    <Image source={{ uri: article.thumbnail_url }} resizeMode="cover" accessibilityIgnoresInvertColors
           style={[styles.photo, { borderRadius: radius.control, backgroundColor: colors.raised, opacity: read ? 0.75 : 1 }]} />
  );

  const headline = (
    <>
      <Text numberOfLines={3} style={[reading.listTitle, { color: read ? colors.textMuted : colors.text }]}>{article.title}</Text>
      {layout.showSummary && article.summary ? (
        <Text numberOfLines={2} style={[type.phoneSmall, { color: colors.textMuted }]}>{article.summary}</Text>
      ) : null}
    </>
  );
  const title = (
    <Pressable
      onPress={() => onOpen(article)}
      accessibilityRole="button"
      accessibilityLabel={[article.title, match, facts, read && 'read'].filter(Boolean).join(', ')}
      accessibilityState={{ selected: !!current }}
      accessibilityActions={[{ name: 'dismiss', label: 'Take off the list' }]}
      onAccessibilityAction={() => onDismiss(article)}
      style={({ pressed }) => [styles.titleTap, pressed && { opacity: 0.6 }]}
    >
      {headline}
    </Pressable>
  );
  const meta = (
    <View style={styles.meta}>
      <View style={styles.text}>
        <Text style={[type.phoneSmall, { color: colors.textMuted }]}>
          {match && <Text style={{ color: read ? colors.textMuted : colors.text, fontWeight: '600' }}>{match}</Text>}
          {match && facts ? ', ' : ''}{facts}
        </Text>
        {topic && (
          <Pressable onPress={() => onTopic(topic)} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Show only ${topic}`}
                     style={[styles.tag, { backgroundColor: colors.raised, borderRadius: radius.tag }]}>
            <Text numberOfLines={1} style={[type.micro, { color: colors.text }]}>{topic}</Text>
          </Pressable>
        )}
      </View>
      <VoteButtons article={article} actions={actions} style={styles.votes} />
    </View>
  );
  const rowStyle = [
    styles.row,
    { backgroundColor: current ? colors.raised : colors.surface, borderBottomColor: colors.line, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth },
  ];

  // Compact with smaller text: the feed and the buttons sit beside the photo, under the title, so a row is
  // as tall as its photo. The photo opens the article too, but only the title is announced.
  if (prefs.density === 'compact' && prefs.textSize === 'small' && photo) {
    const tappable = (
      <Pressable onPress={() => onOpen(article)} accessible={false} importantForAccessibility="no-hide-descendants" testID="row-photo">
        {photo}
      </Pressable>
    );
    return (
      <View style={[rowStyle, styles.tight]} testID="row-tight">
        {layout.photoOnLeft && tappable}
        <View style={styles.text}>{title}{meta}</View>
        {!layout.photoOnLeft && tappable}
      </View>
    );
  }

  return (
    <View style={rowStyle}>
      <Pressable
        onPress={() => onOpen(article)}
        accessibilityRole="button"
        accessibilityLabel={[article.title, match, facts, read && 'read'].filter(Boolean).join(', ')}
        accessibilityState={{ selected: !!current }}
        accessibilityActions={[{ name: 'dismiss', label: 'Take off the list' }]}
        onAccessibilityAction={() => onDismiss(article)}
        style={({ pressed }) => [styles.head, pressed && { opacity: 0.6 }]}
      >
        {layout.photoOnLeft && photo}
        <View style={styles.text}>{headline}</View>
        {!layout.photoOnLeft && photo}
      </Pressable>
      {meta}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4 },
  head: { flexDirection: 'row', gap: 14 },
  tight: { flexDirection: 'row', gap: 12, paddingTop: 10, paddingBottom: 2 },
  titleTap: { gap: 4 },
  text: { flex: 1, gap: 4 },
  photo: { width: 84, height: 84 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingVertical: 6 },
  votes: { marginRight: -10, marginVertical: -6 },
  tag: { alignSelf: 'flex-start', maxWidth: '100%', paddingHorizontal: 9, paddingVertical: 3 },
});
