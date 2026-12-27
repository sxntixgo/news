import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import type { Feed, FeedList } from '@shared/api';

import { Icon, useDs, type IconName } from '../ds';
import { COLLAPSED_KEY, encodeCollapsed, folderUnread, groupByFolder, parseCollapsed, toggleCollapsed, type BaseSelection } from '../listFilter';

/** A place to go: in the sidebar, and on the phone's Feeds page. */
export function NavRow({ icon, label, count, unit = 'unread', selected, nested, strong, onPress }: {
  icon?: IconName;
  label: string;
  count?: number;
  /** What the count is, for VoiceOver. */
  unit?: string;
  selected?: boolean;
  nested?: boolean;
  strong?: boolean;
  onPress: () => void;
}) {
  const { colors, radius, type } = useDs();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={count ? `${label}, ${count} ${unit}` : label}
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.row, nested && styles.nested, { borderRadius: radius.control, backgroundColor: selected ? colors.accentSoft : pressed ? colors.hover : 'transparent' }]}
    >
      {icon && <Icon name={icon} color={selected ? colors.accentText : colors.textMuted} />}
      <Text numberOfLines={1} style={[type.phoneLabel, styles.label, { color: selected ? colors.accentText : colors.text, fontWeight: selected || strong ? '600' : '500' }]}>{label}</Text>
      {!!count && <Text style={[type.phoneSmall, styles.count, { color: colors.textMuted }]}>{count}</Text>}
    </Pressable>
  );
}

/**
 * A remembered set of names on this device, under the web's own keys: the folded folders
 * (and "all"), and which of Hidden and Read list their feeds. Not a secret, but there is no other store here.
 */
function useStoredSet(storeKey: string): [ReadonlySet<string>, (key: string, on?: boolean) => void] {
  const [set, setSet] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    let live = true;
    SecureStore.getItemAsync(storeKey)
      .then((raw) => { if (live && raw) setSet(new Set(parseCollapsed(raw))); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [storeKey]);
  const toggle = useCallback((key: string, on?: boolean) => {
    setSet((prev) => {
      if (on !== undefined && prev.has(key) === on) return prev;
      const next = toggleCollapsed([...prev], key);
      void SecureStore.setItemAsync(storeKey, encodeCollapsed([...next])).catch(() => undefined);
      return next;
    });
  }, [storeKey]);
  return [set, toggle];
}
const OPEN_KEY = 'sidebar-open';

/** The caret at the end of a row with rows under it. */
function Caret({ label, open, onToggle }: { label: string; open: boolean; onToggle: () => void }) {
  const { colors } = useDs();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${open ? 'Close' : 'Open'} ${label}`} accessibilityState={{ expanded: open }}
               onPress={onToggle} style={styles.caret}>
      <Icon name={open ? 'down' : 'right'} color={colors.textMuted} size={20} />
    </Pressable>
  );
}

/** A top row: the place, then its caret, or the caret's room so the counts line up. */
function TopRow({ children, caret }: { children: ReactNode; caret?: ReactNode }) {
  return <View style={styles.folder}><View style={styles.label}>{children}</View>{caret ?? <View style={styles.caret} />}</View>;
}

interface TreeProps {
  feeds: FeedList | null;
  /** null while another page is open: nothing in the tree is current. */
  base: BaseSelection | null;
  onSelect: (base: BaseSelection) => void;
}

/** All feeds, the folders, and the feeds in them. */
export function FeedTree({ feeds, base, onSelect }: TreeProps) {
  const { colors, type } = useDs();
  const [collapsed, toggle] = useStoredSet(COLLAPSED_KEY);
  const allOpen = !collapsed.has('all');
  const folders = feeds?.folders ?? [];
  const { byFolder, unfiled } = useMemo(() => groupByFolder(feeds?.folders ?? [], feeds?.feeds ?? []), [feeds]);

  const rows = (list: Feed[]) => list.map((f) => (
    <NavRow key={f.id} nested label={f.title} count={f.unread} selected={base?.kind === 'feed' && base.id === f.id} onPress={() => onSelect({ kind: 'feed', id: f.id })} />
  ));
  /** Without an `id` ("No folder") there is nothing to ask the server for, so the name is only a heading. */
  const folder = (key: string, label: string, list: Feed[], id?: number) => {
    const shut = collapsed.has(key);
    return (
      <View key={key}>
        <View style={styles.folder}>
          <Pressable accessibilityRole="button" accessibilityLabel={`${shut ? 'Open' : 'Close'} ${label}`} accessibilityState={{ expanded: !shut }}
                     onPress={() => toggle(key)} style={styles.caret}>
            <Icon name={shut ? 'right' : 'down'} color={colors.textMuted} size={20} />
          </Pressable>
          {id === undefined
            ? <Text style={[type.phoneLabel, styles.heading, { color: colors.text }]}>{label}</Text>
            : (
              <View style={styles.label}>
                <NavRow strong label={label} count={folderUnread(list)} selected={base?.kind === 'folder' && base.id === id} onPress={() => onSelect({ kind: 'folder', id })} />
              </View>
            )}
        </View>
        {!shut && rows(list)}
      </View>
    );
  };

  return (
    <View>
      <TopRow caret={<Caret label="All feeds" open={allOpen} onToggle={() => toggle('all')} />}>
        <NavRow icon="paper" label="All feeds" count={feeds?.unread} selected={base?.kind === 'all'} onPress={() => onSelect({ kind: 'all' })} />
      </TopRow>
      {!allOpen ? null : folders.length === 0 ? rows(unfiled) : (
        <>
          {folders.map((d) => folder(`folder-${d.id}`, d.name, byFolder.get(d.id) ?? [], d.id))}
          {unfiled.length > 0 && folder('unfiled', 'No folder', unfiled)}
        </>
      )}
    </View>
  );
}

/** Saved, Hidden and Read. Hidden and Read list their feeds when opened, by the caret or by choosing them. */
export function KeptRows({ feeds, base, onSelect }: TreeProps) {
  const [open, toggle] = useStoredSet(OPEN_KEY);
  const pick = (key: string, next: BaseSelection) => { toggle(key, true); onSelect(next); };
  const hiddenOpen = open.has('hidden');
  const readOpen = open.has('read');
  return (
    <View>
      <TopRow>
        <NavRow icon="save" label="Saved" count={feeds?.saved} unit="saved" selected={base?.kind === 'saved'} onPress={() => onSelect({ kind: 'saved' })} />
      </TopRow>
      <TopRow caret={<Caret label="Hidden" open={hiddenOpen} onToggle={() => toggle('hidden')} />}>
        <NavRow icon="eyeoff" label="Hidden" count={feeds?.hidden} unit="hidden" selected={base?.kind === 'hidden' && base.feed === undefined} onPress={() => pick('hidden', { kind: 'hidden' })} />
      </TopRow>
      {hiddenOpen && (feeds?.feeds ?? []).filter((f) => f.hidden > 0).map((f) => (
        <NavRow key={f.id} nested label={f.title} count={f.hidden} unit="hidden" selected={base?.kind === 'hidden' && base.feed === f.id} onPress={() => onSelect({ kind: 'hidden', feed: f.id })} />
      ))}
      <TopRow caret={<Caret label="Read" open={readOpen} onToggle={() => toggle('read')} />}>
        <NavRow icon="allread" label="Read" count={feeds?.read} unit="read" selected={base?.kind === 'read' && base.feed === undefined} onPress={() => pick('read', { kind: 'read' })} />
      </TopRow>
      {readOpen && (feeds?.feeds ?? []).filter((f) => (f.read ?? 1) > 0).map((f) => (
        <NavRow key={f.id} nested label={f.title} count={f.read} unit="read" selected={base?.kind === 'read' && base.feed === f.id} onPress={() => onSelect({ kind: 'read', feed: f.id })} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 46, paddingHorizontal: 12 },
  nested: { paddingLeft: 46 },
  label: { flex: 1 },
  count: { fontVariant: ['tabular-nums'] },
  folder: { flexDirection: 'row', alignItems: 'center' },
  caret: { width: 34, minHeight: 46, alignItems: 'center', justifyContent: 'center' },
  heading: { flex: 1, paddingHorizontal: 12 },
});
