import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Animated, PanResponder } from 'react-native';

import { decideSwipe, SWIPE_DEADZONE_PX } from '../swipe';

/** Snap-back duration — the web card eases back with no explicit timing; a
 *  short spring is what a finger expects when nothing was decided. */
const SNAP_BACK_MS = 180;

/**
 * The list row wrapped in `web/src/useSwipe.ts`'s gesture: drag the card with
 * your thumb, release past 40 % of its width and right is a like, left is a
 * dismissal; anything else snaps back. All the deciding lives in `decideSwipe`
 * (pure, tested); this file only moves pixels.
 *
 * The axis lock matches the web's rule that vertical wins: whichever direction
 * crosses 8 px first owns the gesture, remembered for its whole life —
 * deciding per event makes a diagonal scroll flicker between the two. A row
 * that went vertical never becomes the responder, so scrolling is untouched;
 * a tap is below the deadzone and falls through to the card's own Pressable.
 */
export function SwipeableRow({
  onLike,
  onDismiss,
  children,
}: {
  /** Released far enough right (web: `onSwipe(article)` → vote +1). */
  onLike: () => void;
  /** Released far enough left (web: `api.dismiss` then the list updates). */
  onDismiss: () => void;
  children: ReactNode;
}) {
  const x = useRef(new Animated.Value(0)).current;
  // Measured once so the threshold is a fraction of *this* row, like the web's
  // `el.offsetWidth`.
  const width = useRef(0);
  // 'h' once a horizontal drag owns the gesture, 'v' once the list is
  // scrolling, null while nothing past the deadzone has happened yet.
  const axis = useRef<'h' | 'v' | null>(null);

  /* The handlers live in refs so the responder below is built exactly once:
     `renderItem` closes over fresh closures on every list update, and a row
     whose PanResponder was rebuilt mid-drag would drop the gesture under the
     thumb — a vote landing while the reader is still dragging is worse than
     one that snaps back. */
  const handlers = useRef({ onLike, onDismiss });
  useEffect(() => {
    handlers.current = { onLike, onDismiss };
  }, [onLike, onDismiss]);

  const pan = useMemo(
    () =>
      PanResponder.create({
        // Never the responder for a touch alone: taps belong to the card.
        onStartShouldSetPanResponder: () => false,
        // Every touch decides its own axis. A scroll never gets a release here, so forget it now,
        // or a row that was once scrolled could not be swiped again.
        onStartShouldSetPanResponderCapture: () => {
          axis.current = null;
          return false;
        },
        onMoveShouldSetPanResponder: (_e, g) => {
          if (axis.current === 'v') return false;
          // The first movement past the deadzone decides — remembered.
          if (
            !axis.current &&
            Math.max(Math.abs(g.dx), Math.abs(g.dy)) > SWIPE_DEADZONE_PX
          ) {
            axis.current = Math.abs(g.dx) > Math.abs(g.dy) ? 'h' : 'v';
          }
          return axis.current === 'h';
        },
        onPanResponderMove: (_e, g) => {
          if (axis.current === 'h') x.setValue(g.dx);
        },
        onPanResponderRelease: (_e, g) => {
          const action =
            axis.current === 'h'
              ? decideSwipe({ dx: g.dx, dy: g.dy, width: width.current })
              : null;
          // The next touch must re-decide its own axis.
          axis.current = null;
          // The web resets the transform and fires the handler in the same
          // breath; the card never flies away — the list updates under it.
          Animated.timing(x, {
            toValue: 0,
            duration: SNAP_BACK_MS,
            useNativeDriver: false, // the drag itself is JS-driven (`setValue` per move event)
          }).start();
          if (action === 'like') handlers.current.onLike();
          else if (action === 'dismiss') handlers.current.onDismiss();
        },
        onPanResponderTerminate: () => {
          axis.current = null;
          Animated.timing(x, {
            toValue: 0,
            duration: SNAP_BACK_MS,
            useNativeDriver: false,
          }).start();
        },
      }),
    [x],
  );

  return (
    <Animated.View
      {...pan.panHandlers}
      style={{ transform: [{ translateX: x }] }}
      onLayout={(e) => {
        width.current = e.nativeEvent.layout.width;
      }}
    >
      {children}
    </Animated.View>
  );
}
