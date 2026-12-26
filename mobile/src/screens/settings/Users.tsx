import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { Account } from '@shared/api';

import { asksBeforeRoleChange } from '../../admin';
import { Button, confirm, IconButton, Note, Panel, Row, showMenu, SwitchRow, useDs, useToast } from '../../ds';
import { describeError } from '../../errors';
import { useLoad } from '../../hooks/useLoad';
import { useSession } from '../../session';

/** Who has an account, who waits for one, and whether people may register: the web's Settings, Users. */
export function Users() {
  const { colors, radius, type } = useDs();
  const { client } = useSession();
  const toast = useToast();
  const { data, error, reload } = useLoad(() => client.accounts());
  // Shown once and stored nowhere else.
  const [made, setMade] = useState<{ username: string; password: string } | null>(null);

  const run = async (change: () => Promise<unknown>, done: string) => {
    try { await change(); toast(done); } catch (e: unknown) { toast(describeError(e), 'error'); }
    await reload();
  };
  const setRole = (a: Account, role: Account['role']) => {
    const change = () => void run(() => client.changeAccount(a.id, { role }), `${a.login} is ${role === 'admin' ? 'an admin' : 'a user'} now.`);
    if (asksBeforeRoleChange(a.role, role)) confirm(`Make ${a.login} a user?`, 'The admin pages go away for them at once.', 'Make a user', change, false);
    else change();
  };
  const newPassword = async (a: Account) => {
    try { setMade(await client.newPassword(a.id)); } catch (e: unknown) { toast(describeError(e), 'error'); }
  };
  const more = (a: Account) => showMenu(a.login, [
    // The identity provider sets the role and holds the password of an account it made.
    ...(a.sso ? [] : [
      a.role === 'admin' ? { text: 'Make a user', onPress: () => setRole(a, 'user') } : { text: 'Make an admin', onPress: () => setRole(a, 'admin') },
      { text: 'New password', onPress: () => confirm(`Give ${a.login} a new password?`, 'The old one stops working. You get one to pass on, and they change it when they sign in.', 'Make a new password', () => void newPassword(a), false) },
    ]),
    a.status === 'off'
      ? { text: 'Turn on', onPress: () => void run(() => client.changeAccount(a.id, { status: 'active' }), `${a.login} can sign in again.`) }
      : { text: 'Turn off', onPress: () => void run(() => client.changeAccount(a.id, { status: 'off' }), `${a.login} was signed out and can't sign in.`) },
    {
      text: 'Delete account', destructive: true,
      onPress: () => confirm(`Delete ${a.login}?`, "Their votes and what they read go too. This can't be undone.", 'Delete account', () => void run(() => client.deleteAccount(a.id), `${a.login} was deleted.`)),
    },
  ]);
  const hint = (a: Account) => [a.id === data?.me && 'That is you', a.status === 'off' && 'Turned off', a.sso && 'Single sign-on'].filter(Boolean).join('. ');

  const waiting = data?.accounts.filter((a) => a.status === 'waiting') ?? [];
  return (
    <>
      {waiting.length > 0 && (
        <Panel title="Waiting for you">
          {waiting.map((a, i) => (
            <Row key={a.id} first={i === 0} label={a.login} hint={`Asked on ${a.created_at.slice(0, 10)}`}>
              <Button variant="quiet" label={`Refuse ${a.login}`} onPress={() => void run(() => client.deleteAccount(a.id), `${a.login} was refused.`)}>Refuse</Button>
              <Button label={`Accept ${a.login}`} onPress={() => void run(() => client.changeAccount(a.id, { status: 'active' }), `${a.login} can sign in now.`)}>Accept</Button>
            </Row>
          ))}
        </Panel>
      )}
      <Panel title="Users" loading={!data} error={error} onRetry={() => void reload()}>
        {made && (
          <Note tone="ok" title={`The new password of ${made.username}`} action={
            <View><Text selectable style={[type.code, { color: colors.text }]}>{made.password}</Text><Button variant="quiet" onPress={() => setMade(null)}>Hide</Button></View>
          }>Copy it now, it is not shown again. They have to change it when they sign in.</Note>
        )}
        {data?.accounts.filter((a) => a.status !== 'waiting').map((a, i) => (
          <Row key={a.id} first={i === 0} label={a.login} hint={hint(a)}>
            {a.role === 'admin' && <Text style={[type.micro, styles.tag, { color: colors.text, backgroundColor: colors.raised, borderRadius: radius.tag }]}>Admin</Text>}
            {/* Not on your own row: the server refuses it. */}
            {a.id !== data.me && <IconButton icon="more" label={`${a.login}, more`} onPress={() => more(a)} />}
          </Row>
        ))}
      </Panel>
      {data && (
        <Panel title="Registration">
          {data.sso
            ? <Row first label="People can't create an account" hint="Single sign-on is on: its groups decide who gets in" />
            : <SwitchRow first label="People can create an account" hint="They wait until an admin accepts them" value={data.open} onChange={(open) => void run(() => client.setRegistration(open), open ? 'People can register now.' : 'Nobody can register now.')} />}
        </Panel>
      )}
    </>
  );
}

const styles = StyleSheet.create({ tag: { paddingHorizontal: 9, paddingVertical: 4, overflow: 'hidden' } });
