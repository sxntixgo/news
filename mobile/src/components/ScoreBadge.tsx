import { Text } from 'react-native';

import { font, useColors } from '../theme';

/**
 * The score is a 0–1 relevance figure the server already computed; this only
 * writes it down — a bare gold number like the web card's `.meta-score`, never
 * a pill or badge, and no percent sign: `{score}` there renders the rounded
 * figure alone, so "72" not "72%".
 */
export function ScoreBadge({
  score,
  /** The reader's title row sets this at `font.small`; the list's meta line is
   *  an 11px line and the number has to sit on it, not above it. */
  size = font.small,
}: {
  score: number | null;
  size?: number;
}) {
  const c = useColors();
  if (score === null) return null;
  return (
    <Text style={{ color: c.accent, fontWeight: '600', fontSize: size }}>
      {Math.round(score * 100)}
    </Text>
  );
}
