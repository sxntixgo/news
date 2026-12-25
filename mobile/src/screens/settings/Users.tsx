import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { AdminUser, AdminUserList } from '@shared/api';

import { asksBeforeRoleChange, canDeleteUser } from '../../admin';
import { plural } from '../../article';
import { Button, confirm, IconButton, Note, Panel, Row, showMenu, useDs, useToast } from '../../ds';
import { describeError } from '../../errors';
import { useLoad } from '../../hooks/useLoad';
import { useSession } from '../../session';

/**
 * People who can sign in. The server refuses to demote or delete the last admin, or to delete yourself;
 * its own words are shown.
 */
export function Users() {
  const { colors, radius, type } = useDs();
  const { client, me } = useSession();
  const toast = useToast();
  const { data, setData, error, reload } = useLoad(() => client.adminUsers());
  // Shown once and stored nowhere else.
  const [temp, setTemp] = useState<{ username: string; password: string } | null>(null);
  // A caller the list does not know still must not be offered to delete itself.
  const meId = data?.me ?? me.id;

  const run = async (fn: () => Promise<AdminUserList>, done: string) => {
    try { setData(await fn()); toast(done); } catch (e: unknown) { toast(describeError(e), 'error'); }
  };
  const setRole = (u: AdminUser, role: 'user' | 'admin') => {
    const change = () => void run(() => client.setUserRole(u.id, role), role === 'admin' ? `${u.username} is an admin now.` : `${u.username} is a reader now.`);
    if (asksBeforeRoleChange(u.role, role)) confirm(`Make ${u.username} a reader?`, 'The admin pages go away for them at once.', 'Make a reader', change, false);
    else change();
  };
  const reset = async (u: AdminUser) => {
    try { setTemp(await client.resetUserPassword(u.id)); await reload(); } catch (e: unknown) { toast(describeError(e), 'error'); }
  };
  const more = (u: AdminUser) => showMenu(u.username, [
    u.role === 'admin' ? { text: 'Make a reader', onPress: () => setRole(u, 'user') } : { text: 'Make an admin', onPress: () => setRole(u, 'admin') },
    { text: 'Reset password', onPress: () => confirm(`Reset the password of ${u.username}?`, 'The old password stops working. You get a temporary one to give them.', 'Reset password', () => void reset(u), false) },
    ...(canDeleteUser(u.id, meId) ? [{
      text: 'Delete user', destructive: true,
      onPress: () => confirm(`Delete ${u.username}?`, "Their votes and what they read go too. This can't be undone.", 'Delete user', () => void run(() => client.deleteUser(u.id), `Deleted ${u.username}.`)),
    }] : []),
  ]);
  const hint = (u: AdminUser) => [
    u.id === meId && 'That is you',
    `${plural(u.votes, 'vote')}, ${u.read_count} read${u.last_login_at ? `, last here ${u.last_login_at.slice(0, 10)}` : ''}`,
    u.must_change_password && 'Must change the password',
  ].filter(Boolean).join('. ');

  return (
    <Panel title="Users" loading={!data} error={error} onRetry={() => void reload()}>
      {temp && (
        <Note tone="ok" title={`Temporary password for ${temp.username}`} action={
          <View><Text selectable style={[type.code, { color: colors.text }]}>{temp.password}</Text><Button variant="quiet" onPress={() => setTemp(null)}>Hide</Button></View>
        }>Copy it now, it is not shown again. They have to change it when they sign in.</Note>
      )}
      {data?.users.map((u, i) => (
        <Row key={u.id} first={i === 0} label={u.username} hint={hint(u)}>
          {u.role === 'admin' && <Text style={[type.micro, styles.tag, { color: colors.text, backgroundColor: colors.raised, borderRadius: radius.tag }]}>Admin</Text>}
          <IconButton icon="more" label={`${u.username}, more`} onPress={() => more(u)} />
        </Row>
      ))}
    </Panel>
  );
}

const styles = StyleSheet.create({ tag: { paddingHorizontal: 9, paddingVertical: 4, overflow: 'hidden' } });
