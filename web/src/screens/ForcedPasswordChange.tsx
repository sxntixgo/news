import { useState } from 'react';
import { api } from '../api/client';
import AuthCard from '../components/AuthCard';
import { Note } from '../daylight/ui';

/**
 * After an admin reset the password. A whole screen, not a message: it is the only thing between a
 * reset account and the articles. The server checks the current password and clears the flag.
 */
export function ForcedPasswordChange({ username, onDone }: { username: string; onDone: () => void }) {
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.changePassword(form.current, form.next, form.confirm);
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const field = (key: keyof typeof form, label: string, autoComplete: string, placeholder?: string) => (
    <label className="dl-field">{label}
      <input className="dl-input" type="password" value={form[key]} autoComplete={autoComplete} placeholder={placeholder} autoFocus={key === 'current'}
             onChange={(e) => setForm({ ...form, [key]: e.target.value })} required />
    </label>
  );
  return (
    <AuthCard title="Change your password" sub={`You are signed in as ${username}. An admin reset this password, so choose a new one before you read.`}>
      {error && <div className="autherror"><Note tone="err" role="alert">{error}</Note></div>}
      <form onSubmit={submit}>
        {field('current', 'Current password', 'current-password', 'The password you were given')}
        {field('next', 'New password', 'new-password')}
        {field('confirm', 'Repeat the new password', 'new-password')}
        <button type="submit" className="dl-btn is-primary is-large" disabled={busy}>{busy ? 'Changing password…' : 'Change password'}</button>
      </form>
      {/* A way out for someone who got the wrong temporary password. */}
      <p className="last"><button type="button" className="dl-link textbtn" onClick={() => void api.logout().finally(onDone)}>Sign out</button></p>
    </AuthCard>
  );
}
