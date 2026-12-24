/**
 * The swipe decision, tested as pure math: what a gesture means.
 *
 * These are the web's `useSwipe` rules — vertical wins at the first move,
 * 8 px of deadzone, past 40 % of the width the action fires, anything else
 * snaps back — with right = like and left = dismiss.
 */
import { SWIPE_DEADZONE_PX, SWIPE_THRESHOLD, decideSwipe, type SwipeGesture } from './swipe';

const WIDTH = 390; // iPhone 14 logical width

function gesture(dx: number, dy = 0): SwipeGesture {
  return { dx, dy, width: WIDTH };
}

describe('decideSwipe — when a drag becomes an action', () => {
  it('a decisive right swipe likes', () => {
    expect(decideSwipe(gesture(0.6 * WIDTH))).toBe('like');
    expect(decideSwipe(gesture(SWIPE_THRESHOLD * WIDTH + 1))).toBe('like');
  });

  it('a decisive left swipe dismisses', () => {
    expect(decideSwipe(gesture(-0.75 * WIDTH))).toBe('dismiss');
  });

  it('exactly the threshold is not enough — it must be past it', () => {
    // The web tests `Math.abs(dx) > width * 0.4`, so a drag of exactly 40 %
    // snaps back. A phone action this expensive cannot fire on a boundary.
    expect(decideSwipe(gesture(0.4 * WIDTH))).toBeNull();
    expect(decideSwipe(gesture(-0.4 * WIDTH))).toBeNull();
  });

  it('a flick that never left the deadzone snaps back', () => {
    expect(decideSwipe(gesture(SWIPE_DEADZONE_PX, 0))).toBeNull();
    expect(decideSwipe({ dx: SWIPE_DEADZONE_PX, dy: 1, width: WIDTH })).toBeNull();
    // ...but one pixel past it, with the distance to match, is a swipe.
    expect(
      decideSwipe({ dx: SWIPE_DEADZONE_PX + 1, dy: 0, width: 2 * SWIPE_DEADZONE_PX }),
    ).toBe('like');
  });

  it('a diagonal drag that moved vertically first is a scroll', () => {
    // Same horizontal distance, no vertical movement → an action.
    expect(decideSwipe(gesture(0.6 * WIDTH))).toBe('like');
    // With any meaningful vertical component the list won the gesture.
    expect(decideSwipe({ dx: 0.6 * WIDTH, dy: 24, width: WIDTH })).toBeNull();
    expect(decideSwipe({ dx: -0.9 * WIDTH, dy: SWIPE_DEADZONE_PX + 1, width: WIDTH })).toBeNull();
  });

  it('a tap snaps back', () => {
    expect(decideSwipe(gesture(0))).toBeNull();
    expect(decideSwipe(gesture(2))).toBeNull();
  });

  it('never invents a third action', () => {
    const outcomes = new Set([
      decideSwipe(gesture(WIDTH)),
      decideSwipe(gesture(-WIDTH)),
      decideSwipe(gesture(0)),
    ]);
    for (const outcome of outcomes) {
      expect(['like', 'dismiss', null]).toContain(outcome);
    }
  });

  it('scales with the container, not with pixels: a narrow row needs less travel', () => {
    // 40 % of a 200 px row is 80 px; 40 % of a 390 px card is 156.
    expect(decideSwipe({ dx: 81, dy: 0, width: 200 })).toBe('like');
    expect(decideSwipe({ dx: 81, dy: 0, width: 390 })).toBeNull();
  });

  it('a missing or zero width never divides', () => {
    expect(decideSwipe(gesture(100))).toBeNull();
    expect(decideSwipe({ dx: 100, dy: 0, width: 0 })).toBeNull();
    for (const width of [undefined, null, -5]) {
      expect(() => decideSwipe({ dx: 100, dy: 0, width: width as number | undefined })).not.toThrow();
      expect(decideSwipe({ dx: 100, dy: 0, width: width as number | undefined })).toBeNull();
    }
  });

  it('exposes the same numbers the web uses', () => {
    // web/src/useSwipe.ts: `Math.abs(dx) > 8` and `width * 0.4`.
    expect(SWIPE_DEADZONE_PX).toBe(8);
    expect(SWIPE_THRESHOLD).toBe(0.4);
  });
});
