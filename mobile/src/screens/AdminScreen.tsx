import type { ComponentType } from 'react';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { AppColors } from '../theme';
import { font, space, useColors } from '../theme';
import { AdminUsersScreen } from './AdminUsersScreen';
import { CallLogScreen } from './CallLogScreen';
import { InsightsScreen } from './InsightsScreen';
import { SettingsScreen } from './SettingsScreen';

/** Everything the admin area holds. Adding a screen is one entry here plus its
 *  component — the list, the title and the back navigation all follow. */
const SECTIONS: { key: string; label: string; hint: string; Screen: ComponentType }[] = [
  {
    key: 'users',
    label: 'Users',
    hint: 'Roles, password resets and accounts.',
    Screen: AdminUsersScreen,
  },
  {
    key: 'call-log',
    label: 'Call log',
    hint: 'What was sent to the model, and what came back.',
    Screen: CallLogScreen,
  },
  {
    key: 'insights',
    label: 'Insights',
    hint: 'Is the ranking any good? Measured against your votes.',
    Screen: InsightsScreen,
  },
  {
    key: 'settings',
    label: 'Settings',
    hint: 'The LLM server, models, reader, retention, topics and prompts.',
    Screen: SettingsScreen,
  },
];

/**
 * The admin area on the phone — the web's admin screens and Settings behind one
 * entry.
 *
 * A row opens its screen inside this same sheet (no navigation library; the
 * bar swaps "Done" for "Back"), so the whole area closes as one unit. Gating
 * is the caller's and the server's: this component only exists for admins, but
 * every call it makes answers 403 to anyone else anyway.
 */
export function AdminScreen({ onClose }: { onClose: () => void }) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const [openKey, setOpenKey] = useState<string | null>(null);

  const open = SECTIONS.find((s) => s.key === openKey) ?? null;

  return (
    <View style={styles.container}>
      <View style={styles.bar}>
        <Pressable
          onPress={() => (open ? setOpenKey(null) : onClose())}
          hitSlop={10}
          accessibilityRole="button"
        >
          <Text style={styles.link}>{open ? 'Back' : 'Done'}</Text>
        </Pressable>
        <Text style={styles.barTitle}>{open ? open.label : 'Admin'}</Text>
        {/* keeps the title centred the way the bar would with a right control */}
        <View style={styles.barSpacer} />
      </View>

      {open ? (
        <open.Screen />
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          {SECTIONS.map((s) => (
            <Pressable
              key={s.key}
              onPress={() => setOpenKey(s.key)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <Text style={styles.rowLabel}>{s.label}</Text>
              <Text style={styles.muted}>{s.hint}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

function makeStyles(c: AppColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.bg },
    bar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      borderBottomColor: c.hairlineStrong,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    barTitle: { fontSize: font.title, fontWeight: '600', color: c.ink },
    // Same width as the "Done" side so the title stays centred.
    barSpacer: { minWidth: 44 },
    link: { color: c.accent, fontSize: font.body },
    content: { padding: space.lg, paddingBottom: space.xl * 2 },
    row: {
      gap: space.xs,
      paddingVertical: space.lg,
      borderBottomColor: c.hairlineStrong,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    rowPressed: { opacity: 0.7 },
    rowLabel: { fontSize: font.body, fontWeight: '600', color: c.ink },
    muted: { fontSize: font.small, color: c.inkMuted },
  });
}
