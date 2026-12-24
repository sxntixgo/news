import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import type { Feed, FeedList } from '@shared/api';
import * as SecureStore from 'expo-secure-store';

import type { BaseSelection, Selection } from '../listFilter';
import {
  COLLAPSED_KEY,
  encodeCollapsed,
  folderUnread,
  groupByFolder,
  parseCollapsed,
  toggleCollapsed,
  unreadBadge,
} from '../listFilter';
import type { AppColors } from '../theme';
import { font, radius, space, useColors } from '../theme';
import { setPreference, usePreferences, type Sort } from '../preferences';

/** `.sidebar` on a phone: 260px, and it arrives from off the left edge. */
const PANEL_WIDTH = 260;
/** `transition: transform 0.18s ease-out`. */
const DURATION = 180;

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  /** The drawer's sub-line: who is reading and how much is waiting. */
  username: string;
  /** `feeds?.unread ?? 0` — what the web's sub-line shows. */
  unread: number;
  admin: boolean;
  /** Sort is view state, not a stored preference — the web keeps it in `useState` too. */
  sort: Sort;
  onSort: (sort: Sort) => void;
  /** Sources and counts for the feed-list group; null until they load. */
  feeds: FeedList | null;
  /** Which list is being read — the rows light up accordingly. */
  selection: Selection;
  /** Pick a list; the topic layer and search die with the old choice, as on
   *  the web's `choose()`. The screen also closes the drawer. */
  onSelect: (base: BaseSelection) => void;
  /** Triage mode. A row that opens a reading mode, not a filter — the web's own group 3. */
  onSingleStory: () => void;
  onOpenProfile: () => void;
  onManageFeeds: () => void;
  onOpenAdmin?: () => void;
  onSignOut: () => void;
}

/**
 * The collapsed set, remembered under the web's `sidebar-collapsed` key.
 *
 * A UI preference, not a credential — but this app keeps device state in
 * SecureStore rather than an unencrypted file, and a group being shut is
 * exactly as secret as the theme. Corrupt or absent storage parses to nothing
 * collapsed; a write failure means the grouping works and simply forgets.
 */
function useCollapsed(): [ReadonlySet<string>, (key: string) => void] {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    let live = true;
    SecureStore.getItemAsync(COLLAPSED_KEY)
      .then((raw) => {
        if (live && raw) setCollapsed(new Set(parseCollapsed(raw)));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const toggle = useCallback((key: string) => {
    // Computed from the live state, not a mount-time snapshot: two groups are
    // toggled in quick succession and the second write must not undo the first.
    setCollapsed((prev) => {
      const next = new Set(toggleCollapsed([...prev], key));
      void SecureStore.setItemAsync(COLLAPSED_KEY, encodeCollapsed([...next])).catch(
        () => undefined,
      );
      return next;
    });
  }, []);
  return [collapsed, toggle];
}

/** Feeds under each folder plus the feeds filed nowhere — the web's `group()`. */
function group(list: FeedList | null): { groups: FolderGroup[]; unfiled: Feed[] } {
  const folders = list?.folders ?? [];
  const { byFolder, unfiled } = groupByFolder(folders, list?.feeds ?? []);
  return {
    groups: folders.map((folder) => ({ folder, feeds: byFolder.get(folder.id) ?? [] })),
    unfiled,
  };
}

interface FolderGroup {
  folder: { id: number; name: string };
  feeds: Feed[];
}

/**
 * The reading list's menu, slid in from the left: the same groups and the same
 * words as `web/src/components/Drawer.tsx` — All feeds with its collapsible
 * folders, Saved, Hidden with the hidden feeds under it, "One at a time", then
 * the display preferences and everything that used to sit in the old header.
 * Choosing a preference does not close it; choosing a list does, exactly as on
 * the web, because a reader who picked a feed came for that feed.
 */
export function Drawer({
  open, onClose, username, unread, admin, sort, onSort, feeds, selection, onSelect,
  onSingleStory, onOpenProfile, onManageFeeds, onOpenAdmin, onSignOut,
}: DrawerProps) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const prefs = usePreferences();
  const [collapsed, toggleCollapse] = useCollapsed();

  const { groups, unfiled } = useMemo(() => group(feeds), [feeds]);
  // Per-feed hidden counts — "everything I subscribed to is below the
  // threshold" must stay distinguishable from "one noisy feed is".
  const hiddenFeeds = useMemo(
    () => (feeds?.feeds ?? []).filter((f) => f.hidden > 0),
    [feeds],
  );
  const base = selection.base;

  // One feed row, nested under its folder or hanging off All feeds directly.
  const feedRow = (f: Feed) => (
    <Row
      key={f.id}
      label={f.title}
      count={unreadBadge(f.unread)}
      active={base.kind === 'feed' && base.id === f.id}
      onPress={() => onSelect({ kind: 'feed', id: f.id })}
      nested
    />
  );

  // The panel and the scrim share one driver: `1` is open. Keeping it a single
  // Animated.Value means the two cannot drift apart mid-slide.
  const progress = useRef(new Animated.Value(open ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(progress, {
      toValue: open ? 1 : 0,
      duration: DURATION,
      // `transition: transform 0.18s ease-out`.
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [open, progress]);

  return (
    <Animated.View
      style={[styles.layer, { opacity: progress }]}
      pointerEvents={open ? 'auto' : 'none'}
      // Closed, the panel is off-screen but still in the tree; a reader should
      // not be sent through it.
      accessibilityElementsHidden={!open}
    >
      {/* `.drawer-scrim` — rgba(0, 0, 0, 0.4), and tapping it is what closes. */}
      <Pressable
        style={styles.scrim}
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="Close menu"
      />

      <Animated.View
        style={[
          styles.panel,
          { transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-PANEL_WIDTH, 0] }) }] },
        ]}
      >
        <ScrollView contentContainerStyle={styles.scroll}>
          <View style={styles.head}>
            <Text style={styles.wordmark}>Better News</Text>
            <Text style={styles.sub}>{`${username || 'Reader'} · ${unread} unread`}</Text>
          </View>

          {/* 1. The sources. "All feeds" with a trailing caret that shuts every
              feed list at once, then the folders — the name opens the folder,
              the caret only collapses it ("No folder" has nothing to ask the
              server for, so its label stays a plain heading). */}
          <View style={styles.lists}>
            <View style={styles.rowLine}>
              <Row
                label="All feeds"
                count={unreadBadge(feeds?.unread ?? 0)}
                active={base.kind === 'all'}
                onPress={() => onSelect({ kind: 'all' })}
                grow
              />
              <Caret
                shut={collapsed.has('all')}
                label="All feeds"
                onToggle={() => toggleCollapse('all')}
              />
            </View>
            {!collapsed.has('all') &&
              (groups.length === 0
                ? unfiled.map(feedRow)
                : [
                    ...groups.map(({ folder, feeds: rows }) => {
                      const key = `folder-${folder.id}`;
                      const shut = collapsed.has(key);
                      return (
                        <View key={key}>
                          <View style={styles.rowLine}>
                            <Caret
                              shut={shut}
                              label={folder.name}
                              onToggle={() => toggleCollapse(key)}
                            />
                            <Row
                              label={folder.name}
                              count={unreadBadge(folderUnread(rows))}
                              active={base.kind === 'folder' && base.id === folder.id}
                              onPress={() => onSelect({ kind: 'folder', id: folder.id })}
                              grow
                            />
                          </View>
                          {/* No body for an empty folder: its gap would read as a missing row. */}
                          {!shut && rows.map(feedRow)}
                        </View>
                      );
                    }),
                    unfiled.length > 0 && (
                      <View key="unfiled">
                        <View style={styles.rowLine}>
                          <Caret
                            shut={collapsed.has('unfiled')}
                            label="No folder"
                            onToggle={() => toggleCollapse('unfiled')}
                          />
                          <Text style={styles.heading}>No folder</Text>
                        </View>
                        {!collapsed.has('unfiled') && unfiled.map(feedRow)}
                      </View>
                    ),
                  ])}
          </View>

          {/* 2. The lists that are not the reading list: what the reader kept
              and what was kept from them. Peers of All feeds, same left edge. */}
          <View style={styles.lists}>
            <Row
              label="Saved articles"
              count={unreadBadge(feeds?.saved ?? 0)}
              active={base.kind === 'saved'}
              onPress={() => onSelect({ kind: 'saved' })}
            />
            <View style={styles.rowLine}>
              <Row
                label="Hidden"
                count={unreadBadge(feeds?.hidden ?? 0)}
                active={base.kind === 'hidden' && base.feed === undefined}
                onPress={() => onSelect({ kind: 'hidden' })}
                grow
              />
              {hiddenFeeds.length > 0 && (
                <Caret
                  shut={collapsed.has('hidden')}
                  label="Hidden feeds"
                  onToggle={() => toggleCollapse('hidden')}
                />
              )}
            </View>
            {!collapsed.has('hidden') &&
              hiddenFeeds.map((f) => (
                <Row
                  key={`hidden-${f.id}`}
                  label={f.title}
                  count={unreadBadge(f.hidden)}
                  active={base.kind === 'hidden' && base.feed === f.id}
                  onPress={() => onSelect({ kind: 'hidden', feed: f.id })}
                  nested
                />
              ))}
          </View>

          {/* 3. A row that opens a reading mode, not a filter. */}
          <View style={styles.lists}>
            <Row label="One at a time" onPress={onSingleStory} />
          </View>

          <View style={styles.divider} />

          <View style={styles.groups}>
            <View style={styles.settings}>
              <Toggle
                label="Photos"
                name="Show photos"
                checked={prefs.photos === 'on'}
                onChange={(v) => setPreference('photos', v ? 'on' : 'off')}
              />
              {/* Two positions, so a radiogroup rather than a switch: "on"
                  would not say which side. */}
              <Segmented
                label="Photo side"
                value={prefs.photoSide}
                options={[{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }]}
                onChange={(v) => setPreference('photoSide', v)}
              />
              <Toggle
                label="Compact"
                name="Compact list"
                checked={prefs.density === 'compact'}
                onChange={(v) => setPreference('density', v ? 'compact' : 'comfortable')}
              />
              <Toggle
                label="Tags"
                name="Show tags"
                checked={prefs.tags === 'on'}
                onChange={(v) => setPreference('tags', v ? 'on' : 'off')}
              />
              <Segmented
                label="Sort"
                value={sort}
                options={[{ value: 'score', label: 'Score' }, { value: 'date', label: 'Date' }]}
                onChange={onSort}
              />
              <Segmented
                label="Theme"
                value={prefs.theme}
                options={[
                  { value: 'system', label: 'Auto', name: 'Auto — follow the system' },
                  { value: 'light', label: 'Light' },
                  { value: 'dark', label: 'Dark' },
                ]}
                onChange={(v) => setPreference('theme', v)}
              />
            </View>
          </View>

          <View style={styles.divider} />

          {/* Everything that opens a screen rather than filtering the list. */}
          <View style={styles.footer}>
            <FooterLink label={`Profile — ${username}`} onPress={onOpenProfile} />
            <FooterLink label="Manage feeds" onPress={onManageFeeds} />
            {admin && onOpenAdmin ? (
              <FooterLink label="Server settings" onPress={onOpenAdmin} />
            ) : null}
            <FooterLink label="Sign out" onPress={onSignOut} />
          </View>
        </ScrollView>
      </Animated.View>
    </Animated.View>
  );
}

/** One selectable list: label, optional unread badge, gold while it is the open list. */
function Row({
  label,
  count,
  active = false,
  onPress,
  nested = false,
  grow = false,
}: {
  label: string;
  count?: string | null;
  active?: boolean;
  onPress: () => void;
  /** Feeds hang behind the folder's indent, as on the web. */
  nested?: boolean;
  /** Take the line's width when a caret trails it (web: trailing edge). */
  grow?: boolean;
}) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={label}
      style={[styles.row, nested && styles.rowNested, grow && { flex: 1 }]}
    >
      <Text style={[styles.rowText, active && styles.rowTextActive]} numberOfLines={1}>
        {label}
      </Text>
      {count ? <Text style={styles.count}>{count}</Text> : null}
    </Pressable>
  );
}

/** `.sidebar-collapse` — the trailing caret that only shuts a group open or shut. */
function Caret({
  shut,
  label,
  onToggle,
}: {
  shut: boolean;
  /** `${Expand|Collapse} ${label}`, the web's own accessible name. */
  label: string;
  onToggle: () => void;
}) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  return (
    <Pressable
      onPress={onToggle}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityState={{ expanded: !shut }}
      accessibilityLabel={`${shut ? 'Expand' : 'Collapse'} ${label}`}
      style={styles.caret}
    >
      <Text style={styles.caretText}>{shut ? '▸' : '▾'}</Text>
    </Pressable>
  );
}

/** `.setting-row` with a `role="switch"` in it: name left, control right. */
function Toggle({
  label,
  name = label,
  checked,
  onChange,
}: {
  label: string;
  name?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  return (
    <View style={styles.settingRow}>
      <Text style={styles.settingLabel}>{label}</Text>
      {/* The tap target is bigger than the drawn track, as on the web where
          `.toggle::after` extends it to 50x44 — a switch grown to 44px tall is
          a circle. */}
      <Pressable
        onPress={() => onChange(!checked)}
        hitSlop={{ top: 9, bottom: 9, left: 4, right: 4 }}
        accessibilityRole="switch"
        accessibilityState={{ checked }}
        accessibilityLabel={name}
        style={[styles.track, checked && styles.trackOn]}
      >
        <View style={styles.knob} />
      </Pressable>
    </View>
  );
}

/** `.setting-row` with a `role="radiogroup"` in it. */
function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; name?: string }[];
  onChange: (v: T) => void;
}) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  return (
    <View style={styles.settingRow}>
      <Text style={styles.settingLabel}>{label}</Text>
      <View style={styles.segmented} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map((o) => {
          const selected = value === o.value;
          return (
            <Pressable
              key={o.value}
              onPress={() => onChange(o.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={o.name ?? o.label}
              style={[styles.segment, selected && styles.segmentOn]}
            >
              <Text style={[styles.segmentText, selected && styles.segmentTextOn]}>
                {o.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function FooterLink({ label, onPress }: { label: string; onPress: () => void }) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  return (
    <Pressable onPress={onPress} hitSlop={8} accessibilityRole="button" accessibilityLabel={label}>
      <Text style={styles.link}>{label}</Text>
    </Pressable>
  );
}

function makeStyles(c: AppColors) {
  return StyleSheet.create({
    // Fixed over everything, the scrim first.
    layer: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      zIndex: 25,
    },
    scrim: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      // `.drawer-scrim` is a literal black at 40%, not a token — the web's own value.
      backgroundColor: 'rgba(0, 0, 0, 0.4)',
    },
    panel: {
      position: 'absolute',
      left: 0,
      top: 0,
      bottom: 0,
      width: PANEL_WIDTH,
      backgroundColor: c.bg,
      borderRightWidth: StyleSheet.hairlineWidth,
      borderRightColor: c.hairline,
      // `box-shadow: 2px 0 12px rgba(0, 0, 0, 0.2)`. RN draws that as elevation
      // on Android and has no equivalent knob on iOS, where the hairline edge
      // and the scrim behind it are what separate panel from page.
      ...Platform.select({ android: { elevation: 12 }, default: {} }),
    },
    scroll: { paddingBottom: 44 },

    head: { paddingTop: 56, paddingHorizontal: 28, paddingBottom: 40 },
    wordmark: {
      fontFamily: font.serif,
      fontSize: 24,
      fontWeight: '600',
      letterSpacing: -0.4,
      color: c.ink,
    },
    sub: { marginTop: 8, fontSize: 12, color: c.inkMuted },

    groups: { gap: 18, paddingHorizontal: 28, marginTop: 24 },
    settings: { gap: 22 },

    // The three list groups share the drawer's content width; rows breathe at
    // the 44px tap floor without a visible background.
    lists: { gap: 2, marginTop: 18, paddingHorizontal: 20 },
    rowLine: { flexDirection: 'row', alignItems: 'center' },
    heading: {
      flex: 1,
      fontSize: 11,
      letterSpacing: 0.6,
      textTransform: 'uppercase',
      color: c.inkFaint,
      paddingVertical: 12,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      minHeight: 44,
      paddingHorizontal: 8,
    },
    // The indent rule's job on the web is carried by the indent here.
    rowNested: { paddingLeft: 30 },
    rowText: { flexShrink: 1, fontSize: font.body, color: c.inkSecondary },
    rowTextActive: { color: c.accent, fontWeight: '600' },
    count: { fontSize: 12, color: c.inkFaint },
    caret: { padding: 8 },
    caretText: { fontSize: 11, color: c.inkMuted },

    settingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    settingLabel: { fontSize: font.body, color: c.inkSecondary, flexShrink: 1, paddingRight: space.md },
    track: {
      width: 42,
      height: 26,
      borderRadius: radius.pill,
      paddingHorizontal: 3,
      justifyContent: 'center',
      backgroundColor: c.toggleOff,
    },
    trackOn: { backgroundColor: c.accent, justifyContent: 'flex-end' },
    knob: { width: 20, height: 20, borderRadius: radius.pill, backgroundColor: c.segmentSelected },

    segmented: { flexDirection: 'row', padding: 3, borderRadius: radius.pill, backgroundColor: c.track2 },
    segment: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
    segmentOn: { backgroundColor: c.segmentSelected },
    segmentText: { fontSize: 12, color: c.inkMuted },
    segmentTextOn: { color: c.ink, fontWeight: '600' },

    divider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: c.hairlineStrong,
      marginHorizontal: 28,
      marginTop: 18,
    },
    footer: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: space.xs,
      rowGap: space.xs,
      columnGap: 24,
      paddingTop: 24,
      paddingHorizontal: 28,
    },
    link: { fontSize: font.small, color: c.inkMuted },
  });
}
