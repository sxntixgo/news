import { useState } from 'react';
import type { Me } from '@shared/api';
import { api } from '../api/client';
import { Panel, Row } from '../components/Panel';
import { useToast } from '../components/Toast';
import { ConfirmDialog, ErrorText, Icon, Note, Seg } from '../daylight/ui';
import { useLoad } from '../useLoad';

/** The reader's own account. The server scopes every call to the caller, so no user id is ever sent. */
export function Profile({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  return (
    <div className="dl-cols">
      <div className="dl-stack">
        <Likes />
        <Topics />
      </div>
      <div className="dl-stack">
        <Panel title="Signed in">
          <Row as="div" label={me.username} hint={me.role === 'admin' ? 'Admin' : 'Reader'}>
            <button type="button" className="dl-btn" onClick={onSignOut}><Icon name="exit" />Sign out</button>
          </Row>
        </Panel>
        <Devices />
        {me.can_change_password && <Password />}
      </div>
    </div>
  );
}

function Likes() {
  const toast = useToast();
  const { data, failed, reload } = useLoad(() => api.preferences());
  const [text, setText] = useState<string | null>(null);
  const chosen = Object.entries(data?.stances ?? {});
  const run = async (fn: () => Promise<unknown>, done: string) => {
    try { await fn(); toast(done); } catch (e) { toast((e as Error).message, { tone: 'error' }); }
  };
  return (
    <Panel title="What you like" form loading={!data} failed={failed} onRetry={() => void reload()}
           // The evidence first: the text alone reads as vague, because nothing says what produced it.
           sub={data && <>Built from <b>{data.liked}</b> articles you liked and <b>{data.disliked}</b> you disliked{chosen.length > 0 && ', plus the topics you chose'}.</>}>
      {data && (
        <>
          {chosen.length > 0 && (
            <div className="chips">
              {chosen.map(([t, v]) => <span className="dl-tag" key={t}>{v === 'more' ? `More ${t}` : `Hide ${t}`}</span>)}
            </div>
          )}
          <textarea className="dl-input" rows={8} aria-label="What you like" value={text ?? data.profile_text} onChange={(e) => setText(e.target.value)} />
          <div className="dl-actions">
            <button type="button" className="dl-btn" onClick={() => void run(() => api.regeneratePreferences(), 'Writing it again from your votes. This can take a few minutes.')}>Write it again</button>
            <button type="button" className="dl-btn is-primary" onClick={() => void run(() => api.savePreferences(text ?? data.profile_text), 'Saved what you like.')}>Save text</button>
          </div>
        </>
      )}
    </Panel>
  );
}

function Topics() {
  const toast = useToast();
  const { data, setData, failed, reload } = useLoad(() => api.topics());
  async function set(topic: string, stance: 'more' | 'hide' | null) {
    try {
      await api.setStance(topic, stance);
      setData((d) => d && { topics: d.topics.map((t) => (t.topic === topic ? { ...t, stance } : t)) });
    } catch (e) { toast((e as Error).message, { tone: 'error' }); }
  }
  return (
    <Panel title="Topics" sub="Only for you." loading={!data} failed={failed} onRetry={() => void reload()}>
      <div className="scrollbox">
        {data?.topics.slice(0, 25).map((t) => (
          <Row as="div" key={t.topic} label={t.topic} hint={`${t.articles} ${t.articles === 1 ? 'article' : 'articles'}`}>
            <Seg label={`Show ${t.topic}`} value={t.stance === 'more' || t.stance === 'hide' ? t.stance : 'none'}
                 options={[{ value: 'hide', label: 'Hide' }, { value: 'none', label: 'Normal' }, { value: 'more', label: 'More' }]}
                 onChange={(v) => void set(t.topic, v === 'none' ? null : v)} />
          </Row>
        ))}
        {data?.topics.length === 0 && <p className="dl-muted">No topics yet. They come with the first articles.</p>}
      </div>
    </Panel>
  );
}

function Devices() {
  const toast = useToast();
  const { data, failed, reload } = useLoad(() => api.tokens());
  const [fresh, setFresh] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [asking, setAsking] = useState<{ id: number; name: string } | null>(null);
  return (
    <Panel title="Devices" sub="A token lets another app, such as a phone, use your account. This browser needs none."
           loading={!data} failed={failed} onRetry={() => void reload()}>
      {fresh && (
        <Note tone="ok" role="status" action={<button type="button" className="dl-btn" onClick={() => { void navigator.clipboard?.writeText(fresh); toast('Copied the token.'); }}>Copy</button>}>
          <b>Copy this now, it is not shown again.</b><code className="token-value">{fresh}</code>
        </Note>
      )}
      {data?.tokens.map((t) => (
        <Row as="div" key={t.id} label={t.name} hint={t.last_used_at ? `Last used ${t.last_used_at.slice(0, 10)}` : 'Never used'}>
          <button type="button" className="dl-btn" aria-label={`Remove ${t.name}`} onClick={() => setAsking(t)}>Remove</button>
        </Row>
      ))}
      {data?.tokens.length === 0 && <p className="dl-muted">No devices yet.</p>}
      <form className="folderline" onSubmit={async (e) => {
        e.preventDefault();
        try {
          setFresh((await api.createToken(name.trim())).token);
          setName('');
          void reload();
        } catch (err) { toast((err as Error).message, { tone: 'error' }); }
      }}>
        <input className="dl-input" aria-label="Device name" placeholder="Device name, such as iPhone" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} required />
        <button type="submit" className="dl-btn">Create token</button>
      </form>
      {asking && (
        <ConfirmDialog title={`Remove ${asking.name}?`} confirm="Remove device" onClose={() => setAsking(null)} onConfirm={async () => {
          try { await api.revokeToken(asking.id); toast(`Removed ${asking.name}.`); void reload(); } catch (e) { toast((e as Error).message, { tone: 'error' }); }
          setAsking(null);
        }}>It is signed out at once.</ConfirmDialog>
      )}
    </Panel>
  );
}

function Password() {
  const toast = useToast();
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const field = (key: keyof typeof form, label: string, autoComplete: string) => (
    <label className="dl-field">{label}
      <input className="dl-input" type="password" value={form[key]} autoComplete={autoComplete} onChange={(e) => setForm({ ...form, [key]: e.target.value })} required />
    </label>
  );
  return (
    <Panel title="Password">
      <form className="editform" onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        try {
          await api.changePassword(form.current, form.next, form.confirm);
          setForm({ current: '', next: '', confirm: '' });
          toast('Changed your password.');
        } catch (err) { setError((err as Error).message); }
      }}>
        {field('current', 'Current password', 'current-password')}
        {field('next', 'New password', 'new-password')}
        {field('confirm', 'Repeat the new password', 'new-password')}
        {error && <ErrorText>{error}</ErrorText>}
        <button type="submit" className="dl-btn">Change password</button>
      </form>
    </Panel>
  );
}
