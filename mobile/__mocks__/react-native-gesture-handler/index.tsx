import type { ReactNode } from 'react';
import { View } from 'react-native';

export { View as GestureHandlerRootView } from 'react-native';

type Pan = { onDeactivate: (e: { translationX: number }) => void };
export const usePanGesture = (config: Pan) => config;

/** Gestures are native: a test finds the "gesture" and calls `onRelease` with how far it was dragged. */
export function GestureDetector({ gesture, children }: { gesture: Pan; children: ReactNode }) {
  const release = { onRelease: (translationX: number) => gesture.onDeactivate({ translationX }) };
  return <View testID="gesture" {...release}>{children}</View>;
}
