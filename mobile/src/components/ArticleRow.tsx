import { useMemo } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Article } from '@shared/api';

import type { ArticleActions } from '../hooks/useArticleActions';
import type { AppColors } from '../theme';
import { font, radius, space, useColors } from '../theme';
import { ActionBar } from './ActionBar';
import { ScoreBadge } from './ScoreBadge';
import { TopicChips } from './TopicChips';

/**
 * The phone version of the web card: two rows. A serif headline with the photo
 * at its right, over one meta line (score · reading time · other feeds). No
 * pills, no row borders — whitespace alone separates the stories. Read articles
 * fade to opacity 0.8 with muted ink, never a background tint.
 */
export function ArticleRow({
  article,
  actions,
  onOpen,
}: {
  article: Article;
  actions: ArticleActions;
  onOpen: (article: Article) => void;
}) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);

  return (
    <Pressable
      onPress={() => onOpen(article)}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.row,
        pressed && styles.rowPressed,
        article.state.read && styles.rowRead,
      ]}
    >
      <View style={styles.head}>
        <Text
          style={[styles.title, article.state.read && styles.titleRead]}
          numberOfLines={3}
        >
          {article.title}
        </Text>
        {article.thumbnail_url ? (
          <Image
            source={{ uri: article.thumbnail_url }}
            style={styles.thumb}
            resizeMode="cover"
            accessibilityIgnoresInvertColors
          />
        ) : null}
      </View>

      {/* One meta line, in the web card's order: bare gold score first. */}
      <View style={styles.meta}>
        <ScoreBadge score={article.score} />
        {article.reading_time ? (
          <Text style={styles.metaFact}>{article.reading_time}</Text>
        ) : null}
        {/* Non-null only when de-clickbait actually rewrote the headline, which
            is the server's call, not a comparison done here. */}
        {article.duplicate_count > 0 ? (
          <Text style={styles.metaFact}>
            + {article.duplicate_count} other feed
            {article.duplicate_count === 1 ? '' : 's'}
          </Text>
        ) : null}
      </View>

      {article.original_title ? (
        <Text style={styles.original} numberOfLines={2}>
          Originally: {article.original_title}
        </Text>
      ) : null}

      <TopicChips topics={article.topics} />

      {article.summary ? (
        <Text style={styles.summary} numberOfLines={3}>
          {article.summary}
        </Text>
      ) : null}

      <ActionBar article={article} actions={actions} direction="row" />
    </Pressable>
  );
}

function makeStyles(c: AppColors) {
  return StyleSheet.create({
    row: {
      gap: space.xs,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      backgroundColor: c.bg,
    },
    // The focused rung of the surface scale — the same paint the web row uses.
    rowPressed: { backgroundColor: c.surface2 },
    rowRead: { opacity: 0.8 },

    head: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
    title: {
      flex: 1,
      fontSize: font.title,
      fontWeight: '600',
      fontFamily: font.serif,
      color: c.ink,
    },
    titleRead: { color: c.inkMuted },
    thumb: {
      width: 72,
      height: 72,
      borderRadius: radius.md,
      backgroundColor: c.surface,
    },

    meta: { flexDirection: 'row', gap: space.sm, alignItems: 'baseline' },
    metaFact: { fontSize: font.tiny, color: c.inkMeta },
    original: { fontSize: font.tiny, color: c.inkMuted, fontStyle: 'italic' },
    summary: {
      fontSize: font.small,
      color: c.inkBody,
      lineHeight: 19,
      marginTop: space.xs,
    },
  });
}
