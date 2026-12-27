import type { Me } from '@shared/api';
import type { ViewPrefs } from '../App';
import { Panel, Row, Switch } from '../components/Panel';
import { PageHead, useShell } from '../daylight/Shell';
import { Icon, Seg, Tabs, type IconName } from '../daylight/ui';
import type { View } from '../useView';
import { Insights } from './Insights';
import { Activity } from './Activity';
import { Users } from './Users';
import { ManageFeeds } from './ManageFeeds';
import { Profile } from './Profile';
import { RetentionSettings } from './RetentionSettings';
import { ServerSettings } from './ServerSettings';
import { FeedbackSettings } from './FeedbackSettings';
import { SingleSignOn } from './SingleSignOn';

const SECTIONS = [
  { value: 'profile', label: 'Profile', sub: 'What you like, devices, password', icon: 'person', admin: false, you: true },
  { value: 'view', label: 'View', sub: 'Photos, tags, sorting, text size, theme', icon: 'eye', admin: false },
  { value: 'feeds', label: 'Feeds', sub: 'Add, sort into folders, import', icon: 'feeds', admin: false },
  { value: 'stats', label: 'Your stats', sub: 'How well the scores match what you like', icon: 'bars', admin: true, you: true },
  { value: 'server', label: 'LLM server', sub: 'Model server and models', icon: 'server', admin: true },
  { value: 'retention', label: 'Retention', sub: 'How long articles are kept', icon: 'archive', admin: true },
  { value: 'users', label: 'Users', sub: 'People who can sign in', icon: 'share', admin: true },
  { value: 'feedback', label: 'Feedback', sub: 'Where the Feedback button sends to', icon: 'chat', admin: true },
  { value: 'sso', label: 'Single sign-on', sub: 'Sign in with your own provider', icon: 'link', admin: true },
  { value: 'activity', label: 'Activity', sub: 'Who signed in, and what changed', icon: 'clock', admin: true },
] as const satisfies readonly { value: string; label: string; sub: string; icon: IconName; admin: boolean; you?: boolean }[];

/** Yours (the account menu's Profile) or the app's (Settings): which group a section is in. */
export const isYours = (section: string | undefined) => SECTIONS.some((s) => s.value === section && 'you' in s);

/** The phone's list in three groups: yours, this app's for you, and what only an admin changes for everyone. */
const GROUPS = ['You', 'App settings', 'Admin settings'] as const;
const groupOf = (s: (typeof SECTIONS)[number]) => ('you' in s ? 'You' : s.admin ? 'Admin settings' : 'App settings');

interface SettingsProps {
  section?: string;
  me: Me;
  prefs: ViewPrefs;
  onPrefs: (patch: Partial<ViewPrefs>) => void;
  go: (view: View, section?: string) => void;
  onSignOut: () => void;
  onShortcuts: () => void;
  /** Feeds or reading options changed, so the list has to load again. */
  onChanged: () => void;
  /** Opens the Feedback dialog; absent while the server has no feedback set up. */
  onFeedback?: () => void;
  /** An admin saved Settings, Feedback: ask the server again whether the button shows. */
  onFeedbackChanged?: () => void;
}

/** Tabs on wide screens; on phones a list, and each section is a page. */
export function Settings({ section, me, prefs, onPrefs, go, onSignOut, onShortcuts, onChanged, onFeedback, onFeedbackChanged }: SettingsProps) {
  const phone = useShell().mode === 'phone';
  // Hiding a section is not a permission: every endpoint behind these checks again.
  const sections = SECTIONS.filter((s) => !s.admin || me.role === 'admin');
  const open = sections.find((s) => s.value === section);

  if (phone && !open) {
    return (
      <>
        <PageHead title="Settings" />
        {GROUPS.filter((title) => sections.some((s) => groupOf(s) === title)).map((title) => (
          <section key={title} aria-label={title}>
            <h2 className="dl-navhead">{title}</h2>
            <div className="dl-card settingslist">
              {sections.filter((s) => groupOf(s) === title).map((s) => (
                <button type="button" className="dl-row" key={s.value} onClick={() => go('settings', s.value)}>
                  <Icon name={s.icon} />
                  <span className="grow"><b>{s.label}</b><small>{s.sub}</small></span>
                  <Icon name="right" size={20} />
                </button>
              ))}
            </div>
          </section>
        ))}
        <div className="dl-card settingslist">
          {onFeedback && (
            <button type="button" className="dl-row" onClick={onFeedback}><Icon name="chat" /><span className="grow"><b>Send feedback</b></span></button>
          )}
          <button type="button" className="dl-row" onClick={onSignOut}><Icon name="exit" /><span className="grow"><b>Sign out</b></span></button>
        </div>
      </>
    );
  }
  const current = open?.value ?? 'view';
  // Wide screens show one group at a time: yours from the account menu, the app's from Settings.
  const yours = isYours(current);
  const title = yours ? 'Your account' : 'Settings';
  const tabs = sections.filter((s) => isYours(s.value) === yours);
  return (
    <>
      <PageHead title={phone ? open!.label : title} back={phone ? { label: 'Back to Settings', onClick: () => go('settings') } : undefined} />
      {!phone && tabs.length > 1 && <Tabs label={title} value={current} options={tabs} onChange={(v) => go('settings', v)} />}
      {current === 'profile' && <Profile me={me} onSignOut={onSignOut} />}
      {current === 'view' && <ViewSettings prefs={prefs} onPrefs={onPrefs} onShortcuts={onShortcuts} />}
      {current === 'feeds' && <ManageFeeds isAdmin={me.role === 'admin'} onChanged={onChanged} />}
      {current === 'stats' && <Insights />}
      {current === 'server' && <ServerSettings onLog={() => go('log')} onChanged={onChanged} />}
      {current === 'retention' && <RetentionSettings onChanged={onChanged} />}
      {current === 'users' && <Users />}
      {current === 'feedback' && <FeedbackSettings onChanged={onFeedbackChanged} />}
      {current === 'sso' && <SingleSignOn />}
      {current === 'activity' && <Activity />}
    </>
  );
}

/** Kept on this device, on purpose: what suits a phone does not suit a desktop. */
function ViewSettings({ prefs, onPrefs, onShortcuts }: Pick<SettingsProps, 'prefs' | 'onPrefs' | 'onShortcuts'>) {
  return (
    <div className="dl-cols">
      <Panel title="Articles">
        <Row label="Photos"><Switch label="Photos" checked={prefs.photos === 'on'} onChange={(on) => onPrefs({ photos: on ? 'on' : 'off' })} /></Row>
        <Row as="div" label="Photo side">
          <Seg label="Photo side" value={prefs.photoSide} options={[{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }]} onChange={(photoSide) => onPrefs({ photoSide })} />
        </Row>
        <Row label="Compact" hint="Headlines without summaries"><Switch label="Compact" checked={prefs.density === 'compact'} onChange={(on) => onPrefs({ density: on ? 'compact' : 'comfortable' })} /></Row>
        <Row label="Tags"><Switch label="Tags" checked={prefs.tags === 'on'} onChange={(on) => onPrefs({ tags: on ? 'on' : 'off' })} /></Row>
        <Row as="div" label="Sort by">
          <Seg label="Sort by" value={prefs.sort} options={[{ value: 'score', label: 'Score' }, { value: 'date', label: 'Date' }]} onChange={(sort) => onPrefs({ sort })} />
        </Row>
      </Panel>
      <Panel title="This app">
        <Row as="div" label="Text size">
          <Seg label="Text size" value={prefs.textSize} options={[{ value: 'small', label: 'Smaller' }, { value: 'normal', label: 'Normal' }, { value: 'large', label: 'Larger' }]} onChange={(textSize) => onPrefs({ textSize })} />
        </Row>
        <Row as="div" label="Theme">
          <Seg label="Theme" value={prefs.theme} options={[{ value: 'system', label: 'Auto' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} onChange={(theme) => onPrefs({ theme })} />
        </Row>
        <Row as="div" label="Keyboard shortcuts"><button type="button" className="dl-btn" onClick={onShortcuts}>Show shortcuts</button></Row>
      </Panel>
    </div>
  );
}
