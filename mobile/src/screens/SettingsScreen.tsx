import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Card, confirm, LinkRow, Page, PageHead, Row, Segments, SwitchRow, useDs, type IconName } from '../ds';
import { setPreference, usePreferences, type Sort } from '../preferences';
import { useSession } from '../session';
import { Feeds } from './settings/Feeds';
import { ModelLog } from './settings/ModelLog';
import { Profile } from './settings/Profile';
import { Retention } from './settings/Retention';
import { Server } from './settings/Server';
import { Users } from './settings/Users';

const SECTIONS = [
  { value: 'view', label: 'View', sub: 'Photos, tags, sorting, theme', icon: 'settings', admin: false },
  { value: 'profile', label: 'Profile', sub: 'What you like, devices, password', icon: 'person', admin: false },
  { value: 'feeds', label: 'Feeds', sub: 'Add them, sort into folders', icon: 'feeds', admin: false },
  { value: 'server', label: 'Server', sub: 'Model server and models', icon: 'server', admin: true },
  { value: 'retention', label: 'Retention', sub: 'How long articles are kept', icon: 'archive', admin: true },
  { value: 'users', label: 'Users', sub: 'People who can sign in', icon: 'share', admin: true },
] as const satisfies readonly { value: string; label: string; sub: string; icon: IconName; admin: boolean }[];

/** The model log is a page of its own, behind Server. */
export type SettingsPage = (typeof SECTIONS)[number]['value'] | 'log';

/** Boxed tabs on an iPad; on phones a list, and each section is a page. */
export function SettingsScreen({ phone, page, sort, onSort, onOpen, onBack, onChanged, top, bottom }: {
  phone: boolean;
  page: SettingsPage | null;
  sort: Sort;
  onSort: (sort: Sort) => void;
  onOpen: (page: SettingsPage | null) => void;
  /** Out of Settings, on phones. */
  onBack: () => void;
  /** Feeds or reading options changed, so the list has to load again. */
  onChanged: () => void;
  top: number;
  bottom: number;
}) {
  const { colors, radius, type } = useDs();
  const { me, signOut } = useSession();
  // Hiding a section is not a permission: every endpoint behind these checks again.
  const sections = SECTIONS.filter((s) => !s.admin || me.role === 'admin');
  const askSignOut = () => confirm('Sign out of Better News?', 'You need your password or SSO to come back.', 'Sign out', signOut);

  if (page === 'log' && me.role === 'admin') {
    return <Page key="log" top={top} bottom={bottom}><ModelLog onBack={() => onOpen('server')} /></Page>;
  }
  const open = sections.find((s) => s.value === page);
  if (phone && !open) {
    return (
      <Page key="list" top={top} bottom={bottom}>
        <PageHead title="Settings" back={{ label: 'Feeds', onPress: onBack }} />
        <Card style={styles.list}>
          {sections.map((s, i) => <LinkRow key={s.value} icon={s.icon} label={s.label} hint={s.sub} first={i === 0} onPress={() => onOpen(s.value)} />)}
        </Card>
        <Card style={styles.list}><LinkRow icon="exit" label="Sign out" hint={`You are ${me.username}`} first onPress={askSignOut} /></Card>
      </Page>
    );
  }
  const current = open?.value ?? 'view';
  return (
    <Page key={current} top={top} bottom={bottom}>
      <PageHead title={phone ? open!.label : 'Settings'} back={phone ? { label: 'Settings', onPress: () => onOpen(null) } : undefined} />
      {!phone && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabScroll}>
          <View accessibilityRole="tablist" style={[styles.tabs, { backgroundColor: colors.track, borderRadius: radius.tabs }]}>
            {sections.map((s) => {
              const on = s.value === current;
              return (
                <Pressable key={s.value} accessibilityRole="tab" accessibilityLabel={s.label} accessibilityState={{ selected: on }} onPress={() => onOpen(s.value)}
                           style={[styles.tab, { borderRadius: radius.tab }, on && { backgroundColor: colors.selected }]}>
                  <Text style={[type.phoneLabel, { color: on ? colors.accentText : colors.text, fontWeight: on ? '600' : '500' }]}>{s.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      )}
      {current === 'view' && <ViewSettings sort={sort} onSort={onSort} />}
      {current === 'profile' && <Profile onSignOut={askSignOut} />}
      {current === 'feeds' && <Feeds onChanged={onChanged} />}
      {current === 'server' && <Server onLog={() => onOpen('log')} onChanged={onChanged} />}
      {current === 'retention' && <Retention onChanged={onChanged} />}
      {current === 'users' && <Users />}
    </Page>
  );
}

/** Kept on this device, on purpose: what suits a phone does not suit a desktop. */
function ViewSettings({ sort, onSort }: { sort: Sort; onSort: (sort: Sort) => void }) {
  const prefs = usePreferences();
  return (
    <Card style={styles.list}>
      <SwitchRow first label="Photos" value={prefs.photos === 'on'} onChange={(on) => setPreference('photos', on ? 'on' : 'off')} />
      <Row label="Photo side">
        <Segments label="Photo side" value={prefs.photoSide} options={[{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }]} onChange={(v) => setPreference('photoSide', v)} />
      </Row>
      <SwitchRow label="Compact" hint="Headlines without summaries" value={prefs.density === 'compact'} onChange={(on) => setPreference('density', on ? 'compact' : 'comfortable')} />
      <SwitchRow label="Tags" value={prefs.tags === 'on'} onChange={(on) => setPreference('tags', on ? 'on' : 'off')} />
      <Row label="Sort by">
        <Segments label="Sort by" value={sort} options={[{ value: 'score', label: 'Score' }, { value: 'date', label: 'Date' }]} onChange={onSort} />
      </Row>
      <Row label="Theme">
        <Segments label="Theme" value={prefs.theme} options={[{ value: 'system', label: 'Auto' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} onChange={(v) => setPreference('theme', v)} />
      </Row>
    </Card>
  );
}

const styles = StyleSheet.create({
  list: { paddingVertical: 4 },
  tabScroll: { flexGrow: 0 },
  tabs: { flexDirection: 'row', padding: 4 },
  tab: { minHeight: 44, paddingHorizontal: 18, justifyContent: 'center' },
});
