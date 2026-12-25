import { useImperativeHandle } from 'react';
import { View } from 'react-native';
import type { SwipeableProps } from 'react-native-gesture-handler/ReanimatedSwipeable';

export enum SwipeDirection {
  LEFT = 'left',
  RIGHT = 'right',
}

/** Gestures are native: a test finds the row by 'swipe-row' and calls `onSwipe` with a direction. */
export default function Swipeable({ ref, enabled = true, onSwipeableWillOpen, children }: SwipeableProps) {
  useImperativeHandle(ref, () => ({ close: () => {}, openLeft: () => {}, openRight: () => {}, reset: () => {} }));
  const swipe = { onSwipe: enabled ? onSwipeableWillOpen : undefined };
  return <View testID='swipe-row' {...swipe}>{children}</View>;
}
