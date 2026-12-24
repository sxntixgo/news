import { useMemo } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Article } from '@shared/api';

import type { ArticleActions } from '../hooks/useArticleActions';
import { cardLayout, usePreferences } from '../preferences';
import type { AppColors } from '../theme';
import { font, radius, space, useColors } from '../theme';
import { ActionBar } from './ActionBar';
import { ScoreBadge } from './ScoreBadge';

/**
 * `web/src/relativeTime.ts`, kept in sync by hand because a metro bundle cannot
 * import across the `web/` boundary. "2h", "3d" — short on purpose: this shares
 * one line with the score, the source and three word-buttons at 390px. A feed's
 * wrong or future publication date is a real case and reads as "now".
 */
function relativeTime(iso: string | null): string {
  if (!iso) return '';
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '';

  const seconds = Math.max(0, (Date.now() - then) / 1000);
  if (seconds < 60) return 'now';
  const minutes = seconds / 60;
  if (minutes < 60) return `${Math.floor(minutes)}m`;
  const hours = minutes / 60;
  if (hours < 24) return `${Math.floor(hours)}h`;
  const days = hours / 24;
  if (days < 7) return `${Math.floor(days)}d`;
  const weeks = days / 7;
  if (weeks < 5) return `${Math.floor(weeks)}w`;
  // Past a month the exact age stops mattering; that it is old is the point.
  return `${Math.floor(days / 30)}mo`;
}

/**
 * The phone version of the web card: two rows — the story, then one line with
 * everything read and everything pressed. React Native has no float, so the
 * photo sits beside a flexible text column instead of inside its line boxes;
 * everything else is the web's, including which preferences remove what (photos
 * off takes the image, compact takes the summary, tags on adds one topic to the
 * meta line). No pills, no row borders — whitespace alone separates stories, and
 * a read article fades to opacity 0.8 with muted ink, never a background tint.
 */
export function ArticleRow({
  article,
  actions,
  onOpen,
  feedName,
  onTopic,
}: {
  article: Article;
  actions: ArticleActions;
  onOpen: (article: Article) => void;
  /** Which paper ran it — resolved by the screen, which already holds the feeds. */
  feedName?: string;
  /** Tap the card's topic to filter the list by it (web: `onTopic?.(topics[0])`). */
  onTopic?: (topic: string) => void;
}) {
  const c = useColors();
  const prefs = usePreferences();
  // Every number below 900px comes from one place, so the preferences cannot be
  // applied in one corner of the card and forgotten in another.
  const layout = useMemo(() => cardLayout(prefs), [prefs]);
  const styles = useMemo(() => makeStyles(c, layout), [c, layout]);

  const age = relativeTime(article.published_at);
  const tag = layout.showTag ? article.topics[0] : undefined;
  // The web truncates the tag at 13ch rather than wrapping the meta line.
  const shownTag = tag && tag.length > layout.tagMaxChars ? `${tag.slice(0, layout.tagMaxChars - 1)}…` : tag;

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
      {/* The photo first, on the chosen side: a floated image narrows the text
          beside it, and this is as close as RN comes to that. */}
      <View style={styles.head}>
        {layout.showPhoto && layout.photoOnLeft && article.thumbnail_url ? (
          <Image
            source={{ uri: article.thumbnail_url }}
            style={[styles.thumb, styles.thumbLeft, article.state.read && styles.thumbRead]}
            resizeMode="cover"
            accessibilityIgnoresInvertColors
          />
        ) : null}
        <View style={styles.text}>
          <Text
            style={[styles.title, article.state.read && styles.titleRead]}
            numberOfLines={3}
          >
            {article.title}
          </Text>
          {layout.showSummary && article.summary ? (
            <Text style={styles.summary}>{article.summary}</Text>
          ) : null}
        </View>
        {layout.showPhoto && !layout.photoOnLeft && article.thumbnail_url ? (
          <Image
            source={{ uri: article.thumbnail_url }}
            style={[styles.thumb, styles.thumbRight, article.state.read && styles.thumbRead]}
            resizeMode="cover"
            accessibilityIgnoresInvertColors
          />
        ) : null}
      </View>

      {/* One line: the facts on the left in the web's order, the three action
          words on the right. No "Open" — it is display:none below 900px there,
          and the whole card opens the reader here anyway. */}
      <View style={styles.meta}>
        <View style={styles.facts}>
          <ScoreBadge score={article.score} size={layout.metaSize} />
          {feedName ? (
            <Text style={styles.source} numberOfLines={1}>
              {feedName}
            </Text>
          ) : null}
          {age ? <Text style={styles.fact}>· {age}</Text> : null}
          {/* Non-null only when the server collapsed a cluster: how many other
              feeds carried the same story. */}
          {article.duplicate_count > 0 ? (
            <Text style={styles.fact}>· {article.duplicate_count}</Text>
          ) : null}
          {tag && shownTag ? (
            onTopic ? (
              // The whole tag is the filter, not the truncated display text —
              // same value the web sends, whose span wraps `topics[0]`.
              <Pressable
                onPress={() => onTopic(tag)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`Filter by topic ${tag}`}
              >
                <Text style={styles.tag}>{`· ${shownTag}`}</Text>
              </Pressable>
            ) : (
              <Text style={styles.tag}>{`· ${shownTag}`}</Text>
            )
          ) : null}
        </View>

        <ActionBar article={article} actions={actions} direction="row" />
      </View>
    </Pressable>
  );
}

function makeStyles(c: AppColors, layout: ReturnType<typeof cardLayout>) {
  return StyleSheet.create({
    // `#article-list { gap: 7px }` is the FlatList's itemSpacing; what lives here
    // is `.article-row { padding: 5px 0 }` — 4px in compact. The ratio between
    // the two (separation vs. the largest gap inside a card, ≥3:1) is what
    // `mobile.spec.ts` measures on the web; changing one side alone breaks it.
    row: {
      paddingHorizontal: space.lg,
      paddingVertical: layout.rowPaddingY,
      backgroundColor: c.bg,
    },
    // The focused rung of the surface scale — the same paint the web row uses.
    rowPressed: { backgroundColor: c.surface2 },
    rowRead: { opacity: 0.8 },

    // `.article-head`: the photo and the text column. No gap of its own — the
    // float's 16px gutter is on the image, and inside the column the summary
    // carries its own 4px top margin (`gap` does not apply outside flex).
    head: { flexDirection: 'row', alignItems: 'flex-start' },
    text: { flex: 1 },
    title: {
      fontSize: layout.titleSize,
      lineHeight: layout.titleLineHeight,
      fontWeight: '400',
      fontFamily: font.serif,
      color: c.ink,
    },
    titleRead: { color: c.inkMuted },
    summary: {
      fontSize: layout.summarySize,
      lineHeight: layout.summaryLineHeight,
      color: c.inkBody,
      marginTop: layout.summaryGap,
    },

    thumb: {
      width: layout.thumb,
      height: layout.thumb,
      borderRadius: radius.md,
      backgroundColor: c.surface,
    },
    // The float's gutter: `margin-left: 16px` on the right, its mirror on the left.
    thumbRight: { marginLeft: layout.photoGap },
    thumbLeft: { marginRight: layout.photoGap },
    thumbRead: { opacity: 0.6 },

    meta: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: space.md,
      marginTop: layout.innerGap,
    },
    facts: { flexShrink: 1, flexDirection: 'row', alignItems: 'baseline', gap: space.sm },
    fact: { fontSize: layout.metaSize, letterSpacing: layout.metaLetterSpacing, color: c.inkMeta },
    source: {
      // The one item on the line with no length limit, so the one that gives way.
      flexShrink: 1,
      fontSize: layout.metaSize,
      letterSpacing: layout.metaLetterSpacing,
      color: c.inkMeta,
    },
    tag: { fontSize: layout.metaSize, letterSpacing: layout.metaLetterSpacing, color: c.inkMeta },
  });
}
