import { useEffect, useMemo, useRef } from 'react';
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
  onOpenProfile: () => void;
  onManageFeeds: () => void;
  onOpenAdmin?: () => void;
  onSignOut: () => void;
}

/**
 * The reading list's menu, slid in from the left: the same four groups and the
 * same words as `web/src/components/Drawer.tsx`, minus the feed lists (the next
 * slice) — the display preferences plus everything that used to sit in the old
 * header. Choosing a preference does not close it, exactly as on the web: a
 * reader who came in here for density usually wanted to see the theme too.
 */
export function Drawer({
  open, onClose, username, unread, admin, sort, onSort,
  onOpenProfile, onManageFeeds, onOpenAdmin, onSignOut,
}: DrawerProps) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const prefs = usePreferences();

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

    groups: { gap: 18, paddingHorizontal: 28 },
    settings: { gap: 22 },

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
