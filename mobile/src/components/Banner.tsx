import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { AppColors } from '../theme';
import { font, radius, space, useColors } from '../theme';

export function Banner({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss?: () => void;
}) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  return (
    <View style={styles.banner}>
      <Text style={styles.text}>{message}</Text>
      {onDismiss ? (
        <Pressable onPress={onDismiss} hitSlop={10} accessibilityLabel="Dismiss">
          <Text style={styles.close}>✕</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function makeStyles(c: AppColors) {
  return StyleSheet.create({
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      backgroundColor: c.dangerSurface,
      borderColor: c.danger,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius.md,
      margin: space.md,
      padding: space.md,
    },
    text: { flex: 1, color: c.danger, fontSize: font.small },
    close: { color: c.danger, fontSize: font.body, paddingHorizontal: space.xs },
  });
}
