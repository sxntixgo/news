import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useDs, useLayout } from '../ds';
import { useNews } from '../news';
import { Reader } from './Reader';

const MOVE = { duration: 180 };
/** Dragged further than this, the article changes; less, and it comes back. */
const COMMIT_PX = 80;
/** Moved this far sideways first, a touch is a swipe; up or down, it scrolls the text. */
const DEADZONE_PX = 12;

/** The open article. A swipe left goes to the next one of the list it was opened from, a swipe right to the one before. */
export function ReaderPager({ articleId, sheet, onGo, onClose }: { articleId: number; sheet?: boolean; onGo: (id: number) => void; onClose: () => void }) {
  const { colors } = useDs();
  const { width } = useLayout();
  const { list, found, query } = useNews();
  const { articles, loadMore } = query && found.articles.some((a) => a.id === articleId) ? found : list;
  const place = articles.findIndex((a) => a.id === articleId);
  const previous = place > 0 ? articles[place - 1] : undefined;
  const next = place >= 0 ? articles[place + 1] : undefined;
  // Reading on loads the next page of the list before it runs out.
  useEffect(() => { if (place >= 0 && place >= articles.length - 3) loadMore(); }, [place, articles.length, loadMore]);

  // Beside the list there is less room: it fades before it gets over it.
  const away = sheet ? width : 200;
  const x = useSharedValue(0);
  /** The way it is going. Another swipe while it goes would skip an article. */
  const going = useRef<1 | -1 | 0>(0);
  useEffect(() => {
    x.set(going.current * away);
    x.set(withTiming(0, MOVE));
    going.current = 0;
  }, [articleId, away, x]);

  const go = (way: 1 | -1) => {
    const to = way === 1 ? next : previous;
    if (going.current) return;
    if (!to) { x.set(withTiming(0, MOVE)); return; }
    going.current = way;
    x.set(withTiming(-way * away, MOVE, () => { scheduleOnRN(onGo, to.id); }));
  };
  const pan = usePanGesture({
    activeOffsetX: [-DEADZONE_PX, DEADZONE_PX],
    failOffsetY: [-DEADZONE_PX, DEADZONE_PX],
    // At an end of the list it gives a little, to say that there is no more.
    onUpdate: (e) => { x.set((e.translationX < 0 ? next : previous) ? e.translationX : e.translationX / 5); },
    onDeactivate: (e) => {
      if (Math.abs(e.translationX) > COMMIT_PX) scheduleOnRN(go, e.translationX < 0 ? 1 : -1);
      else x.set(withTiming(0, MOVE));
    },
  });
  const moved = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }], opacity: 1 - Math.min(Math.abs(x.get()) / away, 1) }));

  return (
    <View style={[styles.fill, sheet && { backgroundColor: colors.surface }]}>
      <GestureDetector gesture={pan}>
        <Animated.View style={[styles.fill, moved]}>
          {/* A new one for each article: it starts at its top. */}
          <Reader key={articleId} articleId={articleId} sheet={sheet} onClose={onClose} onPrevious={previous && (() => go(-1))} onNext={next && (() => go(1))} />
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
