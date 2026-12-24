/**
 * Swipe right to like, swipe left to dismiss — the web's `useSwipe` rules as
 * a pure decision, so the thresholds are testable without a gesture.
 *
 * The web attaches these on a coarse pointer only; here every pointer is
 * coarse. What carries over exactly: vertical movement wins the first real
 * move (scrolling must never start a swipe), 8 px of deadzone before anything
 * counts, and past 40 % of the row width the action fires — otherwise the
 * card snaps back.
 */

/** Movement below which nothing has happened yet (`Math.abs(dx) > 8`). */
export const SWIPE_DEADZONE_PX = 8;

/** Fraction of the row's width that decides the gesture (`width * 0.4`). */
export const SWIPE_THRESHOLD = 0.4;

/** Any vertical movement past the deadzone means the list is being scrolled. */
const VERTICAL_WIN_PX = SWIPE_DEADZONE_PX;

export interface SwipeGesture {
  /** Horizontal travel of the drag, right positive. */
  dx: number;
  /** Vertical travel of the drag, down positive. */
  dy: number;
  /** Width of the swiped row; missing on a row that never measured itself. */
  width?: number | null;
}

export type SwipeAction = 'like' | 'dismiss';

/** What releasing this gesture should do — or nothing (snap back). */
export function decideSwipe(g: SwipeGesture): SwipeAction | null {
  const { dx, dy } = g;
  if (!g.width || g.width <= 0) return null;
  // The web decides vertical-vs-horizontal once, at the first move. A pure
  // function only sees where the drag ended, so it is deliberately stricter:
  // any meaningful vertical travel means this was a scroll, however far it
  // slid sideways on the way. Scrolling must never fire an action; a swipe
  // lost to a wobbly finger just snaps back.
  if (Math.abs(dy) > VERTICAL_WIN_PX) return null;
  if (Math.abs(dx) <= SWIPE_DEADZONE_PX) return null;
  if (Math.abs(dx) <= g.width * SWIPE_THRESHOLD) return null;
  return dx > 0 ? 'like' : 'dismiss';
}
