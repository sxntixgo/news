/**
 * The Insights screen's pure decisions: how wide a bar is and how a number
 * reads. Rendering needs no renderer here (see admin.test.ts for why), but the
 * fractions and formats are exactly what the web shows, so they are testable.
 */
import {
  allBelowThreshold,
  barFraction,
  formatPercent,
  formatScore,
  runSecondsLabel,
} from './insights';

describe('bar width', () => {
  it('is the value over the maximum', () => {
    expect(barFraction(3, 12)).toBeCloseTo(0.25);
    expect(barFraction(12, 12)).toBe(1);
  });

  it('is zero when nothing has a height to scale against', () => {
    // An all-empty histogram must not divide by zero and paint NaN-width bars.
    expect(barFraction(0, 0)).toBe(0);
  });

  it('clamps into 0–1 so no bar can overflow its track', () => {
    expect(barFraction(20, 12)).toBe(1);
    expect(barFraction(-3, 12)).toBe(0);
  });
});

describe('number formats', () => {
  it('writes a score with two decimals, as the web does', () => {
    // Threshold and histogram labels: "0.4" must read "0.40".
    expect(formatScore(0.4)).toBe('0.40');
    expect(formatScore(1)).toBe('1.00');
  });

  it('writes an agreement rate as a whole percent', () => {
    // A null rate never reaches this: the screen says "nothing voted on yet"
    // instead, exactly like the web.
    expect(formatPercent(72)).toBe('72%');
  });

  it('writes a run duration in one decimal of seconds, or an em dash', () => {
    expect(runSecondsLabel(4.14)).toBe('4.1s');
    expect(runSecondsLabel(null)).toBe('—');
  });
});

describe('the will-be-empty warning', () => {
  const buckets = [
    { lo: 0, hi: 0.5, n: 3 },
    { lo: 0.5, hi: 1, n: 0 },
  ];

  it('fires when every scored article sits below the threshold', () => {
    expect(allBelowThreshold(buckets, 0.6)).toBe(true);
  });

  it('stays quiet while any non-empty bucket reaches the threshold', () => {
    expect(allBelowThreshold(buckets, 0.35)).toBe(false);
  });

  it('is not a warning when nothing has been scored at all', () => {
    // "Every article is below" over no articles would invent an emergency.
    expect(allBelowThreshold([], 0.35)).toBe(false);
  });
});
