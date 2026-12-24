import { useMemo } from 'react';
import { StyleSheet, Text } from 'react-native';

import type { AppColors } from '../theme';
import { font, space, useColors } from '../theme';

/** One plain-text topic — the web card shows a single tag in muted ink, not chips. */
export function TopicChips({ topics }: { topics: string[] }) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  if (topics.length === 0) return null;
  return (
    <Text style={styles.topic} numberOfLines={1}>
      {topics[0]}
    </Text>
  );
}

function makeStyles(c: AppColors) {
  return StyleSheet.create({
    topic: { fontSize: font.tiny, color: c.inkMuted, marginTop: space.xs },
  });
}
