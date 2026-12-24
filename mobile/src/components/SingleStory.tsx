import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Image,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Article } from '@shared/api';

import type { AppColors } from '../theme';
import { font, radius, space, useColors } from '../theme';

/** The web's 250 ms exit (`EXIT_MS` in `SingleStory.tsx`, mirrored by the CSS
 *  transition on `.single-card`) — the counter never jumps ahead of what the
 *  reader watched leave. */
const EXIT_MS = 250;

/** Drag past this fraction of the card and the vote commits (web: ratio > 0.4). */
const COMMIT_RATIO = 0.4;

/** The web's touchmove deadzone on this card — same 8 px as the list swipe. */
const DEADZONE_PX = 8;

/**
 * Triage one story at a time — the phone port of `web/src/components/SingleStory.tsx`.
 *
 * Uses `article.summary`, never the full body: the triage flow swipes through
 * fifty stories and must not fetch fifty articles nobody stopped to read.
 * Swipe right is Up, left is Down; the three words below the card do the same
 * for anyone who would rather tap. Feeds — top-right, or exiting at the last
 * story — is the only way back to the list, exactly as on the web.
 */
export function SingleStory({
  articles, feedName, onVote, onOpen, onExit,
}: {
  articles: Article[];
  feedName?: (a: Article) => string | undefined;
  /** The screen wires this to `useArticleActions.run` — vote + optimistic merge. */
  onVote: (article: Article, value: 1 | -1) => void;
  onOpen: (article: Article) => void;
  onExit: () => void;
}) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const insets = useSafeAreaInsets();

  // The web's App.tsx owns the index; here there is no other owner, and the
  // mode opens fresh at story one either way.
  const [index, setIndex] = useState(0);
  const x = useRef(new Animated.Value(0)).current;
  const width = useRef(0);

  // A fresh card per article: a drag or an exit transform left over from the
  // previous story must never bleed into the next one.
  useEffect(() => {
    x.setValue(0);
  }, [index, x]);

  const dragging = useRef<'h' | 'v' | null>(null);
  const leaving = useRef(false);

  /* The responder must be built exactly once — rebuilt per render it would be
     swapped under the thumb whenever a vote merges new data mid-drag. So the
     live values (which story, which articles) travel through refs instead of
     closures. */
  const state = useRef({ index, articles, onVote, onExit });
  useEffect(() => {
    state.current = { index, articles, onVote, onExit };
  }, [index, articles, onVote, onExit]);

  function commit(direction: 'left' | 'right', value: 1 | -1) {
    const { index: i, articles: items, onVote: vote } = state.current;
    const article = items[i];
    if (!article || leaving.current) return;
    leaving.current = true;
    vote(article, value);
    // `leaving-right` is translateX(120%): fully off, so the next story never
    // appears mid-slide.
    Animated.timing(x, {
      toValue: direction === 'right' ? width.current * 1.2 : -width.current * 1.2,
      duration: EXIT_MS,
      easing: Easing.bezier(0.2, 0.8, 0.2, 1),
      useNativeDriver: false, // the drag itself is JS-driven (`setValue` per move event)
    }).start(() => {
      leaving.current = false;
      const next = i + 1;
      if (next >= state.current.articles.length) state.current.onExit();
      else setIndex(next);
    });
  }

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        // Vertical wins first here too — this card scrolls its own summary.
        onMoveShouldSetPanResponder: (_e, g) => {
          if (dragging.current === 'v') return false;
          if (
            !dragging.current &&
            Math.max(Math.abs(g.dx), Math.abs(g.dy)) > DEADZONE_PX
          ) {
            dragging.current = Math.abs(g.dx) > Math.abs(g.dy) ? 'h' : 'v';
          }
          return dragging.current === 'h';
        },
        onPanResponderGrant: () => {
          // A committed exit leaves the card off-screen; the effect that moves
          // to the next story resets it, so a new drag always starts at rest.
          x.setValue(0);
        },
        onPanResponderMove: (_e, g) => {
          if (dragging.current === 'h') x.setValue(g.dx);
        },
        onPanResponderRelease: (_e, g) => {
          const wasHorizontal = dragging.current === 'h';
          dragging.current = null;
          if (
            wasHorizontal &&
            width.current > 0 &&
            Math.abs(g.dx) / width.current > COMMIT_RATIO
          ) {
            commit(g.dx > 0 ? 'right' : 'left', g.dx > 0 ? 1 : -1);
            return;
          }
          // Snap back on the web's own curve and duration.
          Animated.timing(x, {
            toValue: 0,
            duration: EXIT_MS,
            easing: Easing.bezier(0.2, 0.8, 0.2, 1),
            useNativeDriver: false,
          }).start();
        },
        // A scroll that steals the gesture must not leave the card parked at
        // half-dragged — the web's transform is reset on touchend too.
        onPanResponderTerminate: () => {
          dragging.current = null;
          Animated.timing(x, {
            toValue: 0,
            duration: EXIT_MS,
            easing: Easing.bezier(0.2, 0.8, 0.2, 1),
            useNativeDriver: false,
          }).start();
        },
      }),
    // `commit` only reads refs and stable values (`x`, the refs above), so one
    // responder serves every story — which is also what keeps a merge from
    // interrupting a drag in progress.
    [x], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const article = articles[index];
  /* Nothing left to triage — the list emptied under the reader. Still a shell
     with its one way out: `fullScreen` has no swipe-to-close, and a black
     screen with no controls is how apps get force-quit. */
  if (!article) {
    return (
      <View style={[styles.shell, { paddingTop: insets.top }]}>
        <View style={styles.top}>
          <Text style={styles.counter}>{`0 OF ${articles.length}`}</Text>
          <Pressable onPress={onExit} hitSlop={8} accessibilityRole="button" accessibilityLabel="Feeds">
            <Text style={styles.exit}>Feeds</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const score = article.score === null ? null : Math.round(article.score * 100);
  const source = feedName?.(article);
  const age = relativeAge(article.published_at);

  return (
    <View style={[styles.shell, { paddingTop: insets.top }]}>
      <View style={styles.top}>
        {/* The web uppercases via CSS; RN has no textTransform on this platform set. */}
        <Text style={styles.counter}>{`${index + 1} OF ${articles.length}`}</Text>
        <Pressable onPress={onExit} hitSlop={8} accessibilityRole="button" accessibilityLabel="Feeds">
          <Text style={styles.exit}>Feeds</Text>
        </Pressable>
      </View>

      <Animated.View
        {...pan.panHandlers}
        style={[styles.card, { transform: [{ translateX: x }] }]}
        onLayout={(e) => {
          width.current = e.nativeEvent.layout.width;
        }}
      >
        {/* Omitted entirely, not an empty box, when there is no photo. */}
        {article.thumbnail_url ? (
          <Image
            source={{ uri: article.thumbnail_url }}
            style={styles.image}
            resizeMode="cover"
            accessibilityIgnoresInvertColors
          />
        ) : null}
        <ScrollView contentContainerStyle={styles.body}>
          <View style={styles.meta}>
            {/* The pill is retained here and nowhere else, as on the web. */}
            {score !== null ? (
              <View style={styles.pill}>
                <Text style={styles.pillText}>{score}</Text>
              </View>
            ) : null}
            {source ? <Text style={styles.source}>{source}</Text> : null}
            {age ? <Text style={styles.age}>{age}</Text> : null}
          </View>
          <Text style={styles.headline}>{article.title}</Text>
          {article.summary ? <Text style={styles.summary}>{article.summary}</Text> : null}
          {/* Plain text joined by middots, no chips — the web's own call. */}
          {article.topics.length > 0 ? (
            <Text style={styles.tags}>{article.topics.join(' · ')}</Text>
          ) : null}
        </ScrollView>
      </Animated.View>

      <View style={styles.actions}>
        <Pressable
          onPress={() => commit('left', -1)}
          accessibilityRole="button"
          accessibilityLabel="Down"
          style={({ pressed }) => [styles.vote, pressed && styles.pressed]}
        >
          <Text style={styles.voteText}>Down</Text>
        </Pressable>
        <Pressable
          onPress={() => onOpen(article)}
          accessibilityRole="button"
          accessibilityLabel="Open"
          style={({ pressed }) => [styles.open, pressed && styles.pressed]}
        >
          <Text style={styles.openText}>Open</Text>
        </Pressable>
        <Pressable
          onPress={() => commit('right', 1)}
          accessibilityRole="button"
          accessibilityLabel="Up"
          style={({ pressed }) => [styles.vote, pressed && styles.pressed]}
        >
          <Text style={styles.voteText}>Up</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** The same "2h"/"3d" ages as the list card, kept local rather than exported. */
function relativeAge(iso: string | null): string {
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
  return `${Math.floor(days / 30)}mo`;
}

function makeStyles(c: AppColors) {
  return StyleSheet.create({
    // The shell is dark in both themes on the web too (`--color-shell-story`).
    shell: { flex: 1, backgroundColor: c.shellStory },

    top: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: space.xl,
      paddingTop: 28,
      paddingBottom: 4,
    },
    // Muted against a permanently-dark ground — `placeholderLabel`, not the
    // theme's inks, exactly like the web's comment says.
    counter: { fontSize: font.tiny, letterSpacing: 1.76, color: c.placeholderLabel },
    exit: { fontSize: font.small, color: c.placeholderLabel },

    card: {
      marginHorizontal: space.xl,
      marginTop: 34,
      flex: 1,
      borderRadius: radius.story,
      backgroundColor: c.surfaceStory,
      overflow: 'hidden',
    },
    image: { width: '100%', height: 220 },

    body: { padding: 26, gap: space.lg, flexGrow: 1, alignItems: 'stretch' },
    meta: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    pill: {
      paddingHorizontal: space.sm,
      paddingVertical: 4,
      borderRadius: radius.pill,
      backgroundColor: c.goldPillSurface,
    },
    pillText: { fontSize: font.tiny, fontWeight: '600', color: c.goldPillInk },
    source: { fontSize: font.small, color: c.inkMuted },
    age: { fontSize: font.small, color: c.inkMuted },

    headline: {
      fontFamily: font.serif,
      fontSize: 27,
      lineHeight: 32,
      fontWeight: '600',
      letterSpacing: -0.4,
      color: c.ink,
    },
    summary: { fontSize: font.body, lineHeight: 24, color: c.inkSecondary },
    tags: { marginTop: space.md, fontSize: font.small, color: c.inkMuted },

    actions: {
      paddingHorizontal: space.xs,
      paddingTop: 26,
      // The web's `padding-bottom: 40px`; the safe area is handled by the modal
      // this renders in, which extends under the home indicator on iOS.
      paddingBottom: 40,
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    vote: {
      width: 52,
      height: 52,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: c.placeholderLabel,
      alignItems: 'center',
      justifyContent: 'center',
    },
    voteText: { fontSize: font.tiny, color: c.placeholderLabel },
    open: {
      flex: 1,
      height: 52,
      marginHorizontal: space.lg,
      borderRadius: radius.pill,
      backgroundColor: c.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    openText: { fontSize: font.small, color: c.offlineInk },
    pressed: { opacity: 0.7 },
  });
}
