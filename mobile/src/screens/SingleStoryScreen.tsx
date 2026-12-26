import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { StoryFacts } from '../components/Reader';
import { Button, Card, cardShadow, Empty, IconButton, PageHead, useDs, useLayout } from '../ds';
import { useNews } from '../news';

/** How long a story takes to leave, or to come back. */
const EXIT = { duration: 250 };
/** Dragged past this part of the card, the vote counts. */
const COMMIT_RATIO = 0.4;
/** Moved this far sideways first, a touch is a swipe; up or down, the card scrolls its own text. */
const DEADZONE_PX = 8;
const MAX_WIDTH = 560;

/**
 * One story at a time: like (swipe right) or dislike (swipe left) moves on to the next. It shows the
 * summary only, or going through fifty stories would load fifty articles nobody stopped to read.
 */
export function SingleStoryScreen() {
  const ds = useDs();
  const { colors, radius, type } = ds;
  const { top, bottom, width } = useLayout();
  const router = useRouter();
  const { list: { articles, loadMore }, selection, sort, actions, feedName } = useNews();
  const [index, setIndex] = useState(0);
  const x = useSharedValue(0);

  /** While a story leaves, another tap or swipe would vote on it again. */
  const leaving = useRef(false);
  useEffect(() => {
    leaving.current = false;
    x.set(0);
  }, [index, x]);
  // The tab stays while another list is picked; that one starts at its first story.
  useEffect(() => { setIndex(0); }, [selection, sort]);
  useEffect(() => { if (index >= articles.length - 5) loadMore(); }, [index, articles.length, loadMore]);

  const next = () => setIndex((i) => i + 1);
  const commit = (value: 1 | -1) => {
    if (!article || leaving.current) return;
    leaving.current = true;
    actions.run(article, value === 1 ? 'like' : 'dislike');
    x.set(withTiming(value * width, EXIT, () => { scheduleOnRN(next); }));
  };
  const pan = usePanGesture({
    activeOffsetX: [-DEADZONE_PX, DEADZONE_PX],
    failOffsetY: [-DEADZONE_PX, DEADZONE_PX],
    onUpdate: (e) => { x.set(e.translationX); },
    onDeactivate: (e) => {
      if (Math.abs(e.translationX) > Math.min(width, MAX_WIDTH) * COMMIT_RATIO) scheduleOnRN(commit, e.translationX > 0 ? 1 : -1);
      else x.set(withTiming(0, EXIT));
    },
  });
  const moved = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const exit = () => router.navigate('/');

  const article = articles[index];
  const saved = !!article?.state.saved;
  return (
    <View style={[styles.page, { paddingTop: top + 8, paddingBottom: Math.max(bottom, 16) + 8 }]}>
      <PageHead title={article ? `${index + 1} of ${articles.length}` : 'One at a time'}>
        {article && <IconButton icon={saved ? 'save-full' : 'save'} label={saved ? 'Saved' : 'Save'} selected={saved} onPress={() => actions.run(article, 'save')} />}
      </PageHead>

      {!article ? (
        <Card>
          <Empty icon="cards" title="No more stories" action={<Button onPress={exit}>Back to the list</Button>}>You went through this list.</Empty>
        </Card>
      ) : (
        <>
          <GestureDetector gesture={pan}>
            <Animated.View testID="story" style={[styles.card, cardShadow(ds), { backgroundColor: colors.surface, borderRadius: radius.card }, moved]}>
              <View style={[styles.fill, styles.clip, { borderRadius: radius.card }]}>
                {article.thumbnail_url && (
                  <Image source={{ uri: article.thumbnail_url }} resizeMode="cover" accessibilityIgnoresInvertColors style={[styles.photo, { backgroundColor: colors.raised }]} />
                )}
                {/* A new one per story: the next must start at its top, not where the last was scrolled to. */}
                <ScrollView key={article.id} testID="story-text" contentContainerStyle={styles.body}>
                  <StoryFacts article={article} feedName={feedName(article)} />
                  <Text style={[type.phoneTitle, styles.title, { color: colors.text }]}>{article.title}</Text>
                  {article.summary && <Text style={[type.phoneBody, { color: colors.textMuted }]}>{article.summary}</Text>}
                  {article.topics.length > 0 && <Text style={[type.phoneSmall, { color: colors.textMuted }]}>{article.topics.join(', ')}</Text>}
                </ScrollView>
              </View>
            </Animated.View>
          </GestureDetector>
          <View style={styles.actions}>
            <View style={[cardShadow(ds), { borderRadius: radius.control }]}><IconButton icon="up" turned floating large label="Dislike" onPress={() => commit(-1)} /></View>
            <Button variant="primary" large style={styles.open} onPress={() => router.push(`/article/${article.id}`)}>Open</Button>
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
  page: { flex: 1, width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', paddingHorizontal: 16, gap: 12 },
  card: { flex: 1 },
  photo: { width: '100%', height: '42%' },
  body: { padding: 22, gap: 12 },
  title: { fontSize: 26, lineHeight: 32 },
  actions: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 18, paddingTop: 6 },
  open: { minWidth: 140, alignSelf: 'center' },
});
