import type { ErrorBoundaryProps } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Button, Card, Empty, useDs } from '../ds';

/** Shown instead of a page that broke; "Load again" draws that page anew. */
export function CrashScreen({ retry }: Pick<ErrorBoundaryProps, 'retry'>) {
  const { colors } = useDs();
  return (
    <View style={[styles.screen, { backgroundColor: colors.ground }]}>
      <Card><Empty icon="warn" title="This page stopped working" action={<Button onPress={() => void retry()}>Load again</Button>} /></Card>
    </View>
  );
}

const styles = StyleSheet.create({ screen: { flex: 1, justifyContent: 'center', padding: 16 } });
