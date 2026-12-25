import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, StyleSheet, Text, View, type DimensionValue } from 'react-native';

import { Icon, type IconName } from '../daylight/Icon';
import { floatShadow, useDs } from './theme';

/** A red triangle, and the words in the normal text colour. */
export function ErrorText({ children }: { children: string }) {
  const { colors, type } = useDs();
  return (
    <View accessible accessibilityRole="alert" accessibilityLabel={children} accessibilityLiveRegion="polite" style={styles.error}>
      <Icon name="warn" color={colors.error} size={18} />
      <Text style={[type.phoneSmall, styles.grow, { color: colors.text }]}>{children}</Text>
    </View>
  );
}

const TONES = {
  info: { fill: 'raised', icon: null, color: 'text' },
  ok: { fill: 'successSoft', icon: 'check', color: 'success' },
  warn: { fill: 'warningSoft', icon: 'warn', color: 'warning' },
  error: { fill: 'errorSoft', icon: 'warn', color: 'error' },
} as const;

/** A message that belongs to what is around it, with one thing to do about it. */
export function Note({ tone = 'info', title, children, action }: { tone?: keyof typeof TONES; title?: string; children?: ReactNode; action?: ReactNode }) {
  const { colors, radius, type } = useDs();
  const t = TONES[tone];
  return (
    <View accessibilityRole={tone === 'error' ? 'alert' : undefined} style={[styles.note, { backgroundColor: colors[t.fill], borderRadius: radius.control }]}>
      {t.icon && <Icon name={t.icon} color={colors[t.color]} size={20} />}
      <View style={styles.noteBody}>
        {title && <Text style={[type.phoneSmall, { color: colors.text, fontWeight: '600' }]}>{title}</Text>}
        {children ? <Text style={[type.phoneSmall, { color: colors.text }]}>{children}</Text> : null}
        {action}
      </View>
    </View>
  );
}

/** Nothing to show: an icon, what is missing, and one thing to do about it. */
export function Empty({ icon, title, children, action }: { icon: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  const { colors, type } = useDs();
  return (
    <View style={styles.empty}>
      <Icon name={icon} color={colors.accentText} size={36} />
      <Text style={[type.phoneLabel, styles.center, { color: colors.text }]}>{title}</Text>
      {children ? <Text style={[type.phoneSmall, styles.center, { color: colors.textMuted }]}>{children}</Text> : null}
      {action}
    </View>
  );
}

/** Gray lines where the content will be. */
export function Loading({ rows = 3, height = 20 }: { rows?: number; height?: number }) {
  const { colors } = useDs();
  const widths: DimensionValue[] = ['92%', '100%', '78%', '96%', '64%'];
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel="Loading" style={styles.loading}>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={{ height, width: widths[i % widths.length], borderRadius: 8, backgroundColor: colors.raised }} />
      ))}
    </View>
  );
}

/* ------------------------------------------------------------------ toast */

type Tone = 'info' | 'error';
const ToastContext = createContext<(message: string, tone?: Tone) => void>(() => undefined);
const ToastItem = createContext<{ message: string; tone: Tone } | null>(null);
export const useToast = () => useContext(ToastContext);
/** Long enough to read, and VoiceOver says it too. */
const SHOW_MS = 5000;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [item, setItem] = useState<{ message: string; tone: Tone } | null>(null);
  const show = useCallback((message: string, tone: Tone = 'info') => {
    setItem({ message, tone });
    AccessibilityInfo.announceForAccessibility(message);
  }, []);
  useEffect(() => {
    if (!item) return;
    const timer = setTimeout(() => setItem(null), SHOW_MS);
    return () => clearTimeout(timer);
  }, [item]);
  return (
    <ToastContext.Provider value={show}>
      <ToastItem.Provider value={item}>{children}</ToastItem.Provider>
    </ToastContext.Provider>
  );
}

/** Where the message of `useToast` floats. */
export function Toasts({ bottom }: { bottom: number }) {
  const item = useContext(ToastItem);
  const ds = useDs();
  const { colors, radius, type } = ds;
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!item) return;
    opacity.setValue(0);
    Animated.timing(opacity, { toValue: 1, duration: 160, useNativeDriver: true }).start();
  }, [item, opacity]);
  if (!item) return null;
  return (
    <View pointerEvents="none" style={[styles.toasts, { bottom }]}>
      <Animated.View accessibilityRole={item.tone === 'error' ? 'alert' : undefined} style={[styles.toast, floatShadow(ds), { opacity, backgroundColor: colors.surface, borderRadius: radius.tabs }]}>
        {item.tone === 'error' && <Icon name="warn" color={colors.error} size={20} />}
        <Text style={[type.phoneLabel, styles.shrink, { color: colors.text, fontWeight: '500' }]}>{item.message}</Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  error: { flexDirection: 'row', gap: 8 },
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  center: { textAlign: 'center' },
  note: { flexDirection: 'row', gap: 10, paddingHorizontal: 14, paddingVertical: 12, marginVertical: 6 },
  noteBody: { flex: 1, gap: 6 },
  empty: { alignItems: 'center', gap: 10, paddingVertical: 36, paddingHorizontal: 24 },
  loading: { gap: 12, paddingVertical: 8 },
  toasts: { position: 'absolute', left: 16, right: 16, alignItems: 'center', zIndex: 5 },
  toast: { flexDirection: 'row', alignItems: 'center', gap: 10, maxWidth: 520, minHeight: 48, paddingHorizontal: 16, paddingVertical: 10 },
});
