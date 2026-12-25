import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Image, PanResponder, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Article } from '@shared/api';

import { Button, Card, cardShadow, Empty, IconButton, useDs } from '../ds';
import type { ArticleActions } from '../hooks/useArticleActions';
import { StoryFacts } from './Reader';

/** How long a story takes to leave, or to come back. */
const EXIT_MS = 250;
/** Dragged past this part of the card, the vote counts. */
const COMMIT_RATIO = 0.4;
const DEADZONE_PX = 8;
const EASING = Easing.bezier(0.2, 0.8, 0.2, 1);

/**
 * One story at a time: like (swipe right) or dislike (swipe left) moves on to the next. It shows the
 * summary only, or going through fifty stories would load fifty articles nobody stopped to read.
 */
export function SingleStory({ articles, actions, feedName, onOpen, onExit, onNearEnd }: {
  articles: Article[];
  actions: ArticleActions;
  feedName: (article: Article) => string | undefined;
  onOpen: (article: Article) => void;
  onExit: () => void;
  /** Time to load the next page. */
  onNearEnd: () => void;
}) {
  const ds = useDs();
  const { colors, radius, type } = ds;
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState(0);
  const x = useRef(new Animated.Value(0)).current;
  const width = useRef(0);
  const axis = useRef<'h' | 'v' | null>(null);
  const leaving = useRef(false);

  // The next story starts at rest, whatever the last one was doing.
  useEffect(() => { x.setValue(0); }, [index, x]);
  useEffect(() => { if (index >= articles.length - 5) onNearEnd(); }, [index, articles.length, onNearEnd]);

  function commit(value: 1 | -1) {
    const article = articles[index];
    if (!article || leaving.current) return;
    leaving.current = true;
    actions.run(article, value === 1 ? 'like' : 'dislike');
    Animated.timing(x, { toValue: value * width.current * 1.2, duration: EXIT_MS, easing: EASING, useNativeDriver: false }).start(() => {
      leaving.current = false;
      setIndex((i) => i + 1);
    });
  }

  // The responder is built once, or a vote that merges new data would replace it under the thumb.
  const latest = useRef(commit);
  latest.current = commit;
  const pan = useMemo(() => {
    const rest = () => Animated.timing(x, { toValue: 0, duration: EXIT_MS, easing: EASING, useNativeDriver: false }).start();
    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onStartShouldSetPanResponderCapture: () => {
        axis.current = null;
        return false;
      },
      // The first movement of a touch decides, and up or down wins: the card scrolls its own text.
      onMoveShouldSetPanResponder: (_e, g) => {
        if (!axis.current && Math.max(Math.abs(g.dx), Math.abs(g.dy)) > DEADZONE_PX) {
          axis.current = Math.abs(g.dx) > Math.abs(g.dy) ? 'h' : 'v';
        }
        return axis.current === 'h';
      },
      onPanResponderMove: (_e, g) => { if (!leaving.current) x.setValue(g.dx); },
      onPanResponderRelease: (_e, g) => {
        if (leaving.current) return;
        if (width.current > 0 && Math.abs(g.dx) / width.current > COMMIT_RATIO) latest.current(g.dx > 0 ? 1 : -1);
        else rest();
      },
      onPanResponderTerminate: rest,
    });
  }, [x]);

  const article = articles[index];
  const saved = !!article?.state.saved;
  return (
    <View style={[styles.page, { paddingTop: insets.top + 8, paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
      <View style={styles.head}>
        <Text accessibilityRole="header" style={[type.phoneSection, styles.fill, { color: colors.text }]}>
          {article ? `${index + 1} of ${articles.length}` : 'One at a time'}
        </Text>
        {article && <IconButton icon={saved ? 'save-full' : 'save'} label={saved ? 'Saved' : 'Save'} selected={saved} onPress={() => actions.run(article, 'save')} />}
        <IconButton icon="close" label="Back to the list" onPress={onExit} />
      </View>

      {!article ? (
        <Card>
          <Empty icon="cards" title="No more stories" action={<Button onPress={onExit}>Back to the list</Button>}>You went through this list.</Empty>
        </Card>
      ) : (
        <>
          <Animated.View
            {...pan.panHandlers}
            onLayout={(e) => { width.current = e.nativeEvent.layout.width; }}
            style={[styles.card, cardShadow(ds), { backgroundColor: colors.surface, borderRadius: radius.card, transform: [{ translateX: x }] }]}
          >
            <View style={[styles.fill, styles.clip, { borderRadius: radius.card }]}>
              {article.thumbnail_url && (
                <Image source={{ uri: article.thumbnail_url }} resizeMode="cover" accessibilityIgnoresInvertColors style={[styles.photo, { backgroundColor: colors.raised }]} />
              )}
              <ScrollView contentContainerStyle={styles.body}>
                <StoryFacts article={article} feedName={feedName(article)} />
                <Text style={[type.phoneTitle, styles.title, { color: colors.text }]}>{article.title}</Text>
                {article.summary && <Text style={[type.phoneBody, { color: colors.textMuted }]}>{article.summary}</Text>}
                {article.topics.length > 0 && <Text style={[type.phoneSmall, { color: colors.textMuted }]}>{article.topics.join(', ')}</Text>}
              </ScrollView>
            </View>
          </Animated.View>
          <View style={styles.actions}>
            <View style={[cardShadow(ds), { borderRadius: radius.control }]}><IconButton icon="up" turned floating large label="Dislike" onPress={() => commit(-1)} /></View>
            <Button variant="primary" large style={styles.open} onPress={() => onOpen(article)}>Open</Button>
            <View style={[cardShadow(ds), { borderRadius: radius.control }]}><IconButton icon="up" floating large label="Like" onPress={() => commit(1)} /></View>
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  clip: { overflow: 'hidden' },
  page: { flex: 1, width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: 16, gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingLeft: 6 },
  card: { flex: 1 },
  photo: { width: '100%', height: '42%' },
  body: { padding: 22, gap: 12 },
  title: { fontSize: 26, lineHeight: 32 },
  actions: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 18, paddingTop: 6 },
  open: { minWidth: 140, alignSelf: 'center' },
});
