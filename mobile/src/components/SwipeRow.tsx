import { useRef, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Swipeable, { SwipeDirection, type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';

import { Icon, useDs, type IconName } from '../ds';

const WIDTH = 104;

/**
 * Pulled aside far enough, a row acts and goes back to its place: right is a like, left marks it
 * read. Nobody has to find out: both also have a button or a VoiceOver action.
 */
export function SwipeRow({ onLike, onDismiss, first, last, children }: {
  onLike: () => void;
  onDismiss: () => void;
  /** At the ends of the card, so its corners stay round. */
  first: boolean;
  last: boolean;
  children: ReactNode;
}) {
  const { card } = useDs().radius;
  const row = useRef<SwipeableMethods>(null);
  return (
    <Swipeable
      ref={row}
      friction={1.4}
      overshootFriction={8}
      leftThreshold={WIDTH * 0.7}
      rightThreshold={WIDTH * 0.7}
      renderLeftActions={() => <Side icon="up" label="Like" />}
      renderRightActions={() => <Side icon="check" label="Read" />}
      containerStyle={[first && { borderTopLeftRadius: card, borderTopRightRadius: card }, last && { borderBottomLeftRadius: card, borderBottomRightRadius: card }]}
      onSwipeableWillOpen={(direction) => {
        row.current?.close();
        if (direction === SwipeDirection.RIGHT) onLike();
        else onDismiss();
      }}
    >
      {children}
    </Swipeable>
  );
}

function Side({ icon, label }: { icon: IconName; label: string }) {
  const { colors, radius, type } = useDs();
  return (
    <View style={[styles.side, { backgroundColor: colors.accentSoft, borderRadius: radius.control }]}>
      <Icon name={icon} color={colors.accentText} size={22} />
      <Text style={[type.phoneSmall, { color: colors.accentText, fontWeight: '600' }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({ side: { width: WIDTH, alignItems: 'center', justifyContent: 'center', gap: 2 } });
