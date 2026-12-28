import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Card, confirm, LinkRow, Page, PageHead, Row, Segments, SwitchRow, useDs, useLayout, type IconName } from '../ds';
import { useLoad } from '../hooks/useLoad';
import { useNews } from '../news';
import { setPreference, usePreferences } from '../preferences';
import { useSession } from '../session';
import { Feedback } from './settings/Feedback';
import { FeedbackSettings } from './settings/FeedbackSettings';
import { Feeds } from './settings/Feeds';
import { LlmServer } from './settings/LlmServer';
import { ModelLog } from './settings/ModelLog';
import { Profile } from './settings/Profile';
import { Retention } from './settings/Retention';
import { Server } from './settings/Server';
import { Stats } from './settings/Stats';
import { Activity } from './settings/Activity';
import { Users } from './settings/Users';

const SECTIONS = [
  { value: 'profile', label: 'Profile', sub: 'What you like, devices, password', icon: 'person', admin: false, group: 'you' },
  { value: 'stats', label: 'Your stats', sub: 'How well the scores match what you like', icon: 'bars', admin: true, group: 'you' },
  { value: 'view', label: 'View', sub: 'Photos, tags, score, sorting, text size, theme', icon: 'eye', admin: false, group: 'app' },
  { value: 'feeds', label: 'Feeds', sub: 'Add them, sort into folders', icon: 'feeds', admin: false, group: 'app' },
  { value: 'server', label: 'Server', sub: 'Where this app gets the news', icon: 'open', admin: false, group: 'app' },
  { value: 'llm', label: 'LLM server', sub: 'Model server and models', icon: 'server', admin: true, group: 'admin' },
  { value: 'retention', label: 'Retention', sub: 'How long articles are kept', icon: 'archive', admin: true, group: 'admin' },
  { value: 'users', label: 'Users', sub: 'People who can sign in', icon: 'share', admin: true, group: 'admin' },
  { value: 'activity', label: 'Activity', sub: 'Who signed in, and what changed', icon: 'clock', admin: true, group: 'admin' },
  { value: 'feedback-settings', label: 'Feedback', sub: 'Where the Feedback button sends', icon: 'chat', admin: true, group: 'admin' },
] as const satisfies readonly { value: string; label: string; sub: string; icon: IconName; admin: boolean; group: 'you' | 'app' | 'admin' }[];

/** The phone's list in three groups: yours, this app's for you, and what only an admin changes for everyone. */
const GROUPS = [['you', 'You'], ['app', 'App settings'], ['admin', 'Admin settings']] as const;

/** The model log is a page of its own, behind LLM server; so is Feedback, below the sections. */
type SettingsPage = (typeof SECTIONS)[number]['value'] | 'log' | 'feedback';

/** Boxed tabs on an iPad; on phones a list, and each section is a page. */
export function SettingsScreen() {
  const { page } = useLocalSearchParams<{ page?: SettingsPage }>();
  const router = useRouter();
  const { phone } = useLayout();
  const { reload } = useNews();
  const { colors, radius, type } = useDs();
  const { me, signOut, client } = useSession();
  // Shown only when the server has it set up; an older server without the route hides it too.
  const feedbackOn = useLoad(() => client.feedbackEnabled().catch(() => false));
  const feedback = feedbackOn.data === true;
  // Asked again whenever Settings comes into view or the app comes back: an admin may have turned
  // Feedback on (or off) on the web while this screen stayed mounted.
  const reloadFeedback = feedbackOn.reload;
  useFocusEffect(useCallback(() => void reloadFeedback(), [reloadFeedback]));
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void reloadFeedback());
    return () => sub.remove();
  }, [reloadFeedback]);
  // Hiding a section is not a permission: every endpoint behind these checks again.
  const sections = SECTIONS.filter((s) => !s.admin || me.role === 'admin');
  const askSignOut = () => confirm('Sign out of Better News?', 'You need your password or SSO to come back.', 'Sign out', signOut);

  if (page === 'log' && me.role === 'admin') {
    return <Page><ModelLog /></Page>;
  }
  if (page === 'feedback') {
    return (
      <Page>
        <PageHead title="Feedback" back={{ label: 'Settings', href: '/settings' }} />
        <Feedback onDone={() => router.replace('/settings')} />
      </Page>
    );
  }
  const feedbackRow = feedback && (
    <Card style={styles.list}><LinkRow icon="chat" label="Send feedback" hint="What works, what doesn't" first onPress={() => router.push('/settings/feedback')} /></Card>
  );
  const open = sections.find((s) => s.value === page);
  if (phone && !open) {
    return (
      <Page>
        <PageHead title="Settings" />
        {GROUPS.filter(([group]) => sections.some((s) => s.group === group)).map(([group, title]) => (
          <View key={group} style={styles.group}>
            <Text accessibilityRole="header" style={[type.phoneSmall, styles.groupTitle, { color: colors.textMuted }]}>{title}</Text>
            <Card style={styles.list}>
              {sections.filter((s) => s.group === group).map((s, i) => (
                <LinkRow key={s.value} icon={s.icon} label={s.label} hint={s.sub} first={i === 0} onPress={() => router.push(`/settings/${s.value}`)} />
              ))}
            </Card>
          </View>
        ))}
        {feedbackRow}
        <Card style={styles.list}><LinkRow icon="exit" label="Sign out" hint={`You are ${me.username}`} first onPress={askSignOut} /></Card>
      </Page>
    );
  }
  const current = open?.value ?? 'profile';
  return (
    <Page key={current}>
      <PageHead title={phone ? open!.label : 'Settings'} back={phone ? { label: 'Settings', href: '/settings' } : undefined} />
      {!phone && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabScroll}>
          <View accessibilityRole="tablist" style={[styles.tabs, { backgroundColor: colors.track, borderRadius: radius.tabs }]}>
            {sections.map((s) => {
              const on = s.value === current;
              return (
                <Pressable key={s.value} accessibilityRole="tab" accessibilityLabel={s.label} accessibilityState={{ selected: on }} onPress={() => router.replace(`/settings/${s.value}`)}
                           style={[styles.tab, { borderRadius: radius.tab }, on && { backgroundColor: colors.selected }]}>
                  <Text style={[type.phoneLabel, { color: on ? colors.accentText : colors.text, fontWeight: on ? '600' : '500' }]}>{s.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      )}
      {current === 'profile' && <Profile onSignOut={askSignOut} />}
      {current === 'view' && <ViewSettings />}
      {current === 'feeds' && <Feeds onChanged={reload} />}
      {current === 'server' && <Server />}
      {current === 'stats' && <Stats />}
      {current === 'llm' && <LlmServer onLog={() => router.push('/settings/log')} onChanged={reload} />}
      {current === 'retention' && <Retention onChanged={reload} />}
      {current === 'users' && <Users />}
      {current === 'activity' && <Activity />}
      {current === 'feedback-settings' && <FeedbackSettings onChanged={() => void feedbackOn.reload()} />}
      {!phone && current === 'profile' && feedbackRow}
    </Page>
  );
}

/** Kept on this device, on purpose: what suits a phone does not suit a desktop. */
function ViewSettings() {
  const { sort, setSort } = useNews();
  const prefs = usePreferences();
  return (
    <Card style={styles.list}>
      <SwitchRow first label="Photos" value={prefs.photos === 'on'} onChange={(on) => setPreference('photos', on ? 'on' : 'off')} />
      <Row label="Photo side">
        <Segments label="Photo side" value={prefs.photoSide} options={[{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }]} onChange={(v) => setPreference('photoSide', v)} />
      </Row>
      <SwitchRow label="Compact" hint="Headlines without summaries" value={prefs.density === 'compact'} onChange={(on) => setPreference('density', on ? 'compact' : 'comfortable')} />
      <SwitchRow label="Tags" value={prefs.tags === 'on'} onChange={(on) => setPreference('tags', on ? 'on' : 'off')} />
      <SwitchRow label="Match score" hint="How well each article fits your interests" value={prefs.score === 'on'} onChange={(on) => setPreference('score', on ? 'on' : 'off')} />
      <Row label="Sort by">
        <Segments label="Sort by" value={sort} options={[{ value: 'score', label: 'Score' }, { value: 'date', label: 'Date' }]} onChange={setSort} />
      </Row>
      <Row label="Text size">
        <Segments label="Text size" value={prefs.textSize} options={[{ value: 'small', label: 'Smaller' }, { value: 'normal', label: 'Normal' }, { value: 'large', label: 'Larger' }]} onChange={(v) => setPreference('textSize', v)} />
      </Row>
      <Row label="Theme">
        <Segments label="Theme" value={prefs.theme} options={[{ value: 'system', label: 'Auto' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} onChange={(v) => setPreference('theme', v)} />
      </Row>
    </Card>
  );
}

const styles = StyleSheet.create({
  list: { paddingVertical: 4 },
  group: { gap: 6 },
  groupTitle: { paddingHorizontal: 16, fontWeight: '600' },
  tabScroll: { flexGrow: 0 },
  tabs: { flexDirection: 'row', padding: 4 },
  tab: { minHeight: 44, paddingHorizontal: 18, justifyContent: 'center' },
});
