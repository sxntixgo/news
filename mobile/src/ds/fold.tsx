import { useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '../daylight/Icon';
import { useDs } from './theme';

/** A line that opens what is under it. */
export function Fold({ title, note, lead, first, children }: { title: string; note?: string; lead?: ReactNode; first?: boolean; children?: ReactNode }) {
  const { colors, type } = useDs();
  const [open, setOpen] = useState(false);
  return (
    <View style={!first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }}>
      <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityHint={note} accessibilityState={{ expanded: open }} onPress={() => setOpen((v) => !v)} style={styles.head}>
        {lead}
        <View style={styles.grow}>
          <Text style={[type.phoneBody, { color: colors.text }]}>{title}</Text>
          {!!note && <Text style={[type.phoneSmall, { color: colors.textMuted }]}>{note}</Text>}
        </View>
        <Icon name={open ? 'down' : 'right'} color={colors.textMuted} size={18} />
      </Pressable>
      {open && <View style={styles.body}>{children}</View>}
    </View>
  );
}

/** Text as it was sent, to be checked letter by letter. */
export function Mono({ title, children }: { title?: string; children: string }) {
  const { colors, radius, type } = useDs();
  return (
    <View style={styles.mono}>
      {title && <Text style={[type.phoneSmall, { color: colors.text, fontWeight: '600' }]}>{title}</Text>}
      <Text selectable style={[type.code, styles.code, { color: colors.text, backgroundColor: colors.raised, borderRadius: radius.inner }]}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingVertical: 8 },
  grow: { flex: 1 },
  body: { paddingBottom: 16 },
  mono: { gap: 6 },
  // iOS has no family called "monospace".
  code: { padding: 12, overflow: 'hidden', fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }) },
});
