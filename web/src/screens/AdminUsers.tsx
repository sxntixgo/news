import { useState } from 'react';
import type { AdminUser, AdminUserList } from '@shared/api';
import { api } from '../api/client';
import { useToast } from '../components/Toast';
import { ConfirmDialog, Loading, Menu, MenuItem, Note } from '../daylight/ui';
import { useLoad } from '../useLoad';

/**
 * People who can sign in. The server refuses to demote or delete the last admin, or to delete
 * yourself; its own words are shown.
 */
export function AdminUsers() {
  const toast = useToast();
  const { data, setData, failed, reload } = useLoad(() => api.adminUsers());
  const [error, setError] = useState<string | null>(null);
  const [temp, setTemp] = useState<{ username: string; password: string } | null>(null);
  const [asking, setAsking] = useState<{ user: AdminUser; what: 'delete' | 'reset' } | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<AdminUserList>, done: string) {
    setError(null);
    setBusy(true);
    try { setData(await fn()); toast(done); } catch (e) { setError((e as Error).message); } finally { setBusy(false); setAsking(null); }
  }
  async function reset(u: AdminUser) {
    setError(null);
    setBusy(true);
    try { setTemp(await api.resetUserPassword(u.id)); await reload(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); setAsking(null); }
  }

  return (
    <div className="dl-stack narrow">
      {error && <Note tone="err" role="alert">{error}</Note>}
      {/* Shown once and stored nowhere else. */}
      {temp && (
        <Note tone="ok" role="status">
          <b>Temporary password for {temp.username}: <code>{temp.password}</code></b>
          Copy it now, it is not shown again. They have to change it when they sign in.
        </Note>
      )}
      {failed && !data ? <Note tone="err" action={<button type="button" className="dl-btn" onClick={() => void reload()}>Try again</button>}>Could not load the users.</Note>
      : !data ? <div className="dl-card"><Loading rows={2} height={48} /></div> : (
        <ul className="dl-card listcard" aria-label="Users">
          {data.users.map((u) => (
            <li className="bigrow" key={u.id}>
              <div className="grow">
                <b>{u.username}</b>
                <small>
                  {u.id === data.me && 'That is you. '}
                  {u.votes} votes, {u.read_count} read{u.last_login_at && `, last here ${u.last_login_at.slice(0, 10)}`}
                  {u.must_change_password && '. Must change the password'}
                </small>
              </div>
              {u.role === 'admin' && <span className="dl-tag">Admin</span>}
              <Menu label={`${u.username}, more`} items={
                <>
                  {u.role === 'admin'
                    ? <MenuItem icon="person" onSelect={() => void run(() => api.setUserRole(u.id, 'user'), `${u.username} is a reader now.`)}>Make a reader</MenuItem>
                    : <MenuItem icon="key" onSelect={() => void run(() => api.setUserRole(u.id, 'admin'), `${u.username} is an admin now.`)}>Make an admin</MenuItem>}
                  <MenuItem icon="refresh" onSelect={() => setAsking({ user: u, what: 'reset' })}>Reset password</MenuItem>
                  {/* Not on your own row: the server refuses it. */}
                  {u.id !== data.me && <MenuItem icon="trash" danger onSelect={() => setAsking({ user: u, what: 'delete' })}>Delete user</MenuItem>}
                </>
              } />
            </li>
          ))}
        </ul>
      )}
      {asking?.what === 'delete' && (
        <ConfirmDialog title={`Delete ${asking.user.username}?`} confirm="Delete user" busy={busy} onClose={() => setAsking(null)}
                       onConfirm={() => void run(() => api.deleteUser(asking.user.id), `Deleted ${asking.user.username}.`)}>
          Their votes and what they read go too. This can't be undone.
        </ConfirmDialog>
      )}
      {asking?.what === 'reset' && (
        <ConfirmDialog title={`Reset the password of ${asking.user.username}?`} confirm="Reset password" danger={false} busy={busy} onClose={() => setAsking(null)}
                       onConfirm={() => void reset(asking.user)}>
          The old password stops working. You get a temporary one to give them.
        </ConfirmDialog>
      )}
    </div>
  );
}
