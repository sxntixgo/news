import { useState } from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';

import type { TokenSummary } from '@shared/api';

import { plural } from '../../article';
import { Button, confirm, Field, Note, Panel, Row, Segments, useDs, useToast } from '../../ds';
import { describeError } from '../../errors';
import { useLoad } from '../../hooks/useLoad';
import { sortTokens, tokenUsageLabel } from '../../profile';
import { useSession } from '../../session';

/** The reader's own account. The server scopes every call to the caller, so no user id is ever sent. */
export function Profile({ onSignOut }: { onSignOut: () => void }) {
  const { me } = useSession();
  return (
    <>
      <Panel title="Signed in">
        <Row first label={me.username} hint={me.role === 'admin' ? 'Admin' : 'Reader'}><Button icon="exit" onPress={onSignOut}>Sign out</Button></Row>
      </Panel>
      <Likes />
      <Topics />
      <Devices />
      {me.can_change_password && <Password />}
    </>
  );
}

function Likes() {
  const { colors, radius, type } = useDs();
  const { client } = useSession();
  const toast = useToast();
  const { data, error, reload } = useLoad(() => client.preferences());
  const [draft, setDraft] = useState<string | null>(null);
  const chosen = Object.entries(data?.stances ?? {}).filter(([, v]) => v === 'more' || v === 'hide');
  const text = draft ?? data?.profile_text ?? '';
  const run = async (fn: () => Promise<unknown>, done: string) => {
    try { await fn(); toast(done); } catch (e: unknown) { toast(describeError(e), 'error'); }
  };
  return (
    <Panel title="What you like" loading={!data} error={error} onRetry={() => void reload()}
           // The evidence first: the text alone reads as vague, because nothing says what produced it.
           sub={data && `Built from ${plural(data.liked, 'article')} you liked and ${data.disliked} you disliked${chosen.length > 0 ? ', plus the topics you chose' : ''}.`}>
      {chosen.length > 0 && (
        <View style={styles.tags}>
          {chosen.map(([t, v]) => (
            <Text key={t} style={[type.micro, styles.tag, { color: colors.text, backgroundColor: colors.raised, borderRadius: radius.tag }]}>{v === 'more' ? `More ${t}` : `Hide ${t}`}</Text>
          ))}
        </View>
      )}
      <Field multiline ariaLabel="What you like" value={text} onChangeText={setDraft} style={styles.space} />
      <View style={styles.buttons}>
        <Button variant="primary" onPress={() => void run(() => client.savePreferences(text), 'Saved what you like.')}>Save text</Button>
        <Button onPress={() => void run(() => client.regeneratePreferences(), 'Writing it again from your votes. This can take a few minutes.')}>Write it again</Button>
      </View>
    </Panel>
  );
}

function Topics() {
  const { colors, type } = useDs();
  const { client } = useSession();
  const toast = useToast();
  const { data, setData, error, reload } = useLoad(() => client.topics());
  const set = async (topic: string, stance: 'more' | 'hide' | null) => {
    try {
      await client.setStance(topic, stance);
      // Only after the server agrees: a choice that lights up on a failed call is not true.
      setData((d) => d && { ...d, topics: d.topics.map((t) => (t.topic === topic ? { ...t, stance } : t)) });
    } catch (e: unknown) { toast(describeError(e), 'error'); }
  };
  return (
    <Panel title="Topics" sub="Only for you." loading={!data} error={error} onRetry={() => void reload()}>
      {data?.topics.slice(0, 25).map((t, i) => (
        <Row key={t.topic} first={i === 0} label={t.topic} hint={plural(t.articles, 'article')}>
          <Segments label={`Show ${t.topic}`} value={t.stance === 'more' || t.stance === 'hide' ? t.stance : 'none'}
                    options={[{ value: 'hide', label: 'Hide' }, { value: 'none', label: 'Normal' }, { value: 'more', label: 'More' }]}
                    onChange={(v) => void set(t.topic, v === 'none' ? null : v)} />
        </Row>
      ))}
      {data?.topics.length === 0 && <Text style={[type.phoneSmall, { color: colors.textMuted }]}>No topics yet. They come with the first articles.</Text>}
    </Panel>
  );
}

function Devices() {
  const { colors, type } = useDs();
  const { client } = useSession();
  const toast = useToast();
  const { data, error, reload } = useLoad(() => client.tokens());
  const [fresh, setFresh] = useState<string | null>(null);
  const [name, setName] = useState('');
  const create = async () => {
    try {
      setFresh((await client.createToken(name.trim())).token);
      setName('');
      void reload();
    } catch (e: unknown) { toast(describeError(e), 'error'); }
  };
  const remove = (t: TokenSummary) => confirm(`Remove ${t.name}?`, 'It is signed out at once.', 'Remove device', () => {
    client.revokeToken(t.id).then(() => { toast(`Removed ${t.name}.`); return reload(); }).catch((e: unknown) => toast(describeError(e), 'error'));
  });
  return (
    <Panel title="Devices" sub="A token lets another app use your account. This app needs none, so removing them all does not sign you out here."
           loading={!data} error={error} onRetry={() => void reload()}>
      {fresh && (
        <Note tone="ok" title="Copy this now, it is not shown again." action={
          <View style={styles.buttons}>
            <Button onPress={() => void Share.share({ message: fresh }).catch(() => undefined)}>Copy or share</Button>
            <Button variant="quiet" onPress={() => setFresh(null)}>Hide</Button>
          </View>
        }><Text selectable>{fresh}</Text></Note>
      )}
      {sortTokens(data?.tokens ?? []).map((t, i) => (
        <Row key={t.id} first={i === 0} label={t.name} hint={tokenUsageLabel(t)}><Button label={`Remove ${t.name}`} onPress={() => remove(t)}>Remove</Button></Row>
      ))}
      {data?.tokens.length === 0 && <Text style={[type.phoneSmall, { color: colors.textMuted }]}>No devices yet.</Text>}
      <Field label="Device name" placeholder="Such as iPhone" maxLength={60} value={name} onChangeText={setName} style={styles.space} />
      <Button disabled={!name.trim()} onPress={() => void create()} style={styles.space}>Create token</Button>
    </Panel>
  );
}

function Password() {
  const { client } = useSession();
  const toast = useToast();
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setError(null);
    try {
      await client.changePassword(form.current, form.next, form.confirm);
      setForm({ current: '', next: '', confirm: '' });
      toast('Changed your password.');
    } catch (e: unknown) { setError(describeError(e)); }
  };
  const field = (key: keyof typeof form, label: string, old = false, problem?: string | null) => (
    <Field label={label} secureTextEntry value={form[key]} onChangeText={(v) => setForm((f) => ({ ...f, [key]: v }))} error={problem} style={styles.space}
           autoComplete={old ? 'current-password' : 'new-password'} textContentType={old ? 'password' : 'newPassword'} />
  );
  return (
    <Panel title="Password">
      {field('current', 'Current password', true)}
      {field('next', 'New password')}
      {field('confirm', 'Repeat the new password', false, error)}
      <Button onPress={() => void submit()} style={styles.space}>Change password</Button>
    </Panel>
  );
}

const styles = StyleSheet.create({
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  tag: { paddingHorizontal: 9, paddingVertical: 4, overflow: 'hidden' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  space: { marginTop: 12 },
});
