import { Text } from 'react-native';

import { font, useColors } from '../theme';

/**
 * The score is a 0–1 relevance figure the server already computed; this only
 * writes it down — a bare gold number like the web card's `.meta-score`, never
 * a pill or badge.
 */
export function ScoreBadge({ score }: { score: number | null }) {
  const c = useColors();
  if (score === null) return null;
  return (
    <Text style={{ color: c.accent, fontWeight: '600', fontSize: font.small }}>
      {Math.round(score * 100)}%
    </Text>
  );
}
