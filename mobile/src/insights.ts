/**
 * The Insights screen's pure logic, kept out of the component so it can be
 * tested without a renderer (see admin.test.ts for why rendering is out).
 */

import type { HistogramBucket } from '@shared/api';

/**
 * How much of its track one bar fills: value over the tallest value. A max of 0
 * means nothing was counted, and every bar is flat — never a division by zero.
 * Clamped to 0–1 so an out-of-range count cannot paint past the track.
 */
export function barFraction(value: number, max: number): number {
  if (max <= 0) return 0;
  const f = value / max;
  return f < 0 ? 0 : f > 1 ? 1 : f;
}

/** A score or threshold with two decimals — the web's `toFixed(2)` labels. */
export function formatScore(n: number): string {
  return n.toFixed(2);
}

/** An agreement rate as a whole percent — the server sends an integer. */
export function formatPercent(rate: number): string {
  return `${rate}%`;
}

/** How long a pipeline run took, or an em dash when it never finished. */
export function runSecondsLabel(seconds: number | null): string {
  return seconds === null ? '—' : `${seconds.toFixed(1)}s`;
}

/**
 * Whether every scored article sits below the threshold, so setting it would
 * empty the reading list — the state a reader actually got stuck in. With no
 * histogram there is nothing to warn about.
 */
export function allBelowThreshold(histogram: HistogramBucket[], threshold: number): boolean {
  return (
    histogram.length > 0 &&
    histogram.every((b) => b.hi <= threshold || b.n === 0)
  );
}
