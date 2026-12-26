import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';

import { Icon, type IconName } from '../daylight/Icon';
import type { Theme } from '../daylight/theme.native';
import { ErrorText } from './feedback';
import { useDs } from './theme';

type Variant = 'primary' | 'secondary' | 'quiet';

const SKINS: Record<Variant, (c: Theme['colors']) => { fill: string; pressed: string; text: string }> = {
  primary: (c) => ({ fill: c.accentFill, pressed: c.accentHover, text: c.accentOn }),
  secondary: (c) => ({ fill: c.raised, pressed: c.hover, text: c.text }),
  quiet: (c) => ({ fill: 'transparent', pressed: c.hover, text: c.accentText }),
};

export function Button({ children, variant = 'secondary', icon, full, large, onPress, disabled, label, style }: {
  children: string;
  variant?: Variant;
  icon?: IconName;
  full?: boolean;
  large?: boolean;
  onPress: () => void;
  disabled?: boolean;
  /** When the words alone do not say what it acts on. */
  label?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, radius, type, size } = useDs();
  const skin = SKINS[variant](colors);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? children}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { minHeight: large ? size.controlLarge : size.control, borderRadius: radius.control, backgroundColor: pressed ? skin.pressed : skin.fill, opacity: disabled ? 0.45 : 1 },
        full ? styles.full : styles.inline,
        style,
      ]}
    >
      {icon && <Icon name={icon} color={skin.text} size={20} />}
      <Text style={[type.phoneLabel, styles.buttonText, { color: skin.text }]}>{children}</Text>
    </Pressable>
  );
}

/** A 44 pt button that is only an icon: `label` is its name. */
export function IconButton({ icon, label, turned, selected, floating, round, large, disabled, busy, onPress }: {
  icon: IconName;
  label: string;
  turned?: boolean;
  /** Leave it out for a button that is not a choice. */
  selected?: boolean;
  /** On its own white card, over a photo or the page. */
  floating?: boolean;
  /** A circle, for a button in a pill. */
  round?: boolean;
  large?: boolean;
  disabled?: boolean;
  busy?: boolean;
  onPress: () => void;
}) {
  const { colors, radius } = useDs();
  const rest = selected ? colors.accentSoft : floating ? colors.surface : 'transparent';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled: !!disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.icon, large && styles.iconLarge, { borderRadius: round ? radius.round : radius.control, opacity: disabled ? 0.35 : 1, backgroundColor: pressed ? colors.hover : rest }]}
    >
      {busy ? <ActivityIndicator size="small" color={colors.textMuted} /> : <Icon name={icon} size={large ? 28 : 22} turned={turned} color={selected ? colors.accentText : floating ? colors.text : colors.textMuted} />}
    </Pressable>
  );
}

/** A segmented radio group: a gray track, the chosen option raised. */
export function Segments<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const { colors, radius, type } = useDs();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[styles.track, { backgroundColor: colors.track, borderRadius: radius.control }]}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={o.label}
            hitSlop={{ top: 4, bottom: 4 }}
            onPress={() => onChange(o.value)}
            style={[styles.option, { borderRadius: radius.inner }, on && { backgroundColor: colors.selected }]}
          >
            <Text style={[type.phoneSmall, { color: on ? colors.accentText : colors.text, fontWeight: on ? '600' : '500' }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A setting: its name and hint, and its control at the right. */
export function Row({ label, hint, children, first }: { label: string; hint?: string; children?: ReactNode; first?: boolean }) {
  const { colors, type } = useDs();
  return (
    <View style={[styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }]}>
      <View style={styles.rowText}>
        <Text style={[type.phoneBody, { color: colors.text }]}>{label}</Text>
        {!!hint && <Text style={[type.phoneSmall, { color: colors.textMuted }]}>{hint}</Text>}
      </View>
      {children}
    </View>
  );
}

/** A setting that is on or off, with the system's switch. */
export function SwitchRow({ label, hint, value, onChange, first }: { label: string; hint?: string; value: boolean; onChange: (value: boolean) => void; first?: boolean }) {
  const { colors, mode } = useDs();
  return (
    <Row label={label} hint={hint} first={first}>
      <Switch
        accessibilityLabel={label}
        accessibilityHint={hint}
        value={value}
        onValueChange={onChange}
        trackColor={{ true: mode === 'dark' ? colors.accentText : colors.accentFill }}
      />
    </Row>
  );
}

/** A row that opens something: a page, or a menu when `value` is given. */
export function LinkRow({ icon, label, hint, value, under, first, onPress }: {
  icon?: IconName;
  label: string;
  hint?: string;
  value?: string;
  /** The value goes under a long hint instead of beside it. */
  under?: boolean;
  first?: boolean;
  onPress: () => void;
}) {
  const { colors, type } = useDs();
  const chosen = value !== undefined && <Text numberOfLines={2} style={[type.phoneSmall, !under && styles.value, { color: colors.accentText, fontWeight: '600' }]}>{value}</Text>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityValue={value === undefined ? undefined : { text: value }}
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed }) => [styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }, pressed && { opacity: 0.6 }]}
    >
      {icon && <Icon name={icon} color={colors.textMuted} />}
      <View style={styles.rowText}>
        <Text style={[type.phoneBody, { color: colors.text, fontWeight: icon ? '600' : '400' }]}>{label}</Text>
        {!!hint && <Text style={[type.phoneSmall, { color: colors.textMuted }]}>{hint}</Text>}
        {under && chosen}
      </View>
      {!under && chosen}
      <Icon name={value === undefined ? 'right' : 'down'} color={colors.textMuted} size={18} />
    </Pressable>
  );
}

/** A labelled text box. Give `ariaLabel` instead when the label is already on screen. */
export function Field({ label, ariaLabel, hint, error, trailing, multiline, style, ...input }: {
  label?: string;
  ariaLabel?: string;
  hint?: string;
  error?: string | null;
  trailing?: ReactNode;
  style?: StyleProp<ViewStyle>;
} & Omit<TextInputProps, 'style'>) {
  const { colors, radius, type } = useDs();
  const [focused, setFocused] = useState(false);
  return (
    <View style={[styles.field, style]}>
      {label && <Text style={[type.phoneLabel, { color: colors.text }]}>{label}</Text>}
      <View
        style={[styles.box, { borderRadius: radius.control, backgroundColor: colors.surface, borderColor: error ? colors.error : focused ? colors.accentFocus : colors.lineStrong }]}
      >
        <TextInput
          {...input}
          multiline={multiline}
          textAlignVertical={multiline ? 'top' : 'center'}
          accessibilityLabel={label ?? ariaLabel}
          accessibilityHint={error ?? hint}
          placeholderTextColor={colors.textMuted}
          selectionColor={colors.accentText}
          onFocus={(e) => { setFocused(true); input.onFocus?.(e); }}
          onBlur={(e) => { setFocused(false); input.onBlur?.(e); }}
          style={[styles.input, multiline && styles.multiline, { fontSize: type.phoneBody.fontSize, color: colors.text }]}
        />
        {trailing}
      </View>
      {!!hint && !error && <Text style={[type.phoneSmall, { color: colors.textMuted }]}>{hint}</Text>}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  button: { flexDirection: 'row', gap: 8, paddingHorizontal: 18, paddingVertical: 10, alignItems: 'center', justifyContent: 'center' },
  buttonText: { textAlign: 'center', flexShrink: 1 },
  inline: { alignSelf: 'flex-start' },
  full: { alignSelf: 'stretch' },
  icon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  iconLarge: { width: 64, height: 64 },
  track: { flexDirection: 'row', padding: 3 },
  option: { minHeight: 36, paddingHorizontal: 13, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12, minHeight: 54, paddingVertical: 9 },
  rowText: { flex: 1, minWidth: 110 },
  value: { maxWidth: '50%', textAlign: 'right' },
  field: { gap: 6 },
  box: { flexDirection: 'row', alignItems: 'center', minHeight: 50, paddingHorizontal: 14, borderWidth: 1.5 },
  input: { flex: 1, minWidth: 0, minHeight: 46, padding: 0 },
  multiline: { minHeight: 150, maxHeight: 360, paddingVertical: 12 },
});
