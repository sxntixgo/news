import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { floatShadow, Icon, useDs, type IconName } from '../ds';

export interface BarItem {
  icon: IconName;
  label: string;
  /** A place shows whether it is open; an action does not. */
  selected?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onPress: () => void;
}

/** Icons only, over the page: the places at the left, then a line, then what acts on the list. */
export function PhoneBar({ items, actions, bottom }: { items: BarItem[]; actions: BarItem[]; bottom: number }) {
  const ds = useDs();
  const { colors, size, radius } = ds;
  const button = (item: BarItem) => (
    <Pressable
      key={item.label}
      accessibilityRole="button"
      accessibilityLabel={item.label}
      accessibilityState={{ selected: item.selected, disabled: !!item.disabled, busy: item.busy }}
      disabled={item.disabled || item.busy}
      onPress={item.onPress}
      style={({ pressed }) => [styles.item, { borderRadius: radius.round, opacity: item.disabled ? 0.35 : 1, backgroundColor: item.selected ? colors.accentSoft : pressed ? colors.hover : 'transparent' }]}
    >
      {item.busy ? <ActivityIndicator size="small" color={colors.textMuted} /> : <Icon name={item.icon} size={24} color={item.selected ? colors.accentText : colors.text} />}
    </Pressable>
  );
  return (
    <View testID="phone-bar" style={[styles.bar, floatShadow(ds), { bottom, height: size.phoneBar, borderRadius: radius.round, backgroundColor: colors.surface }]}>
      {items.map(button)}
      {items.length > 0 && <View style={[styles.line, { backgroundColor: colors.line }]} />}
      {actions.map(button)}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { position: 'absolute', left: 16, right: 16, maxWidth: 440, flexDirection: 'row', alignItems: 'center', padding: 4 },
  item: { flex: 1, height: '100%', alignItems: 'center', justifyContent: 'center' },
  line: { width: 1, height: 28, marginHorizontal: 4 },
});
