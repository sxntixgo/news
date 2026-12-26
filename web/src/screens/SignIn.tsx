import { useEffect, useState } from 'react';
import { isNetworkError, type SsoInfo } from '@shared/api';
import { api } from '../api/client';
import AuthCard from '../components/AuthCard';
import { Icon, Note } from '../daylight/ui';

/** The server sets a session cookie; this screen never handles a token. */
export function SignIn({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Offered only when the server says so. The password form must work without an answer.
  const [sso, setSso] = useState<SsoInfo | null>(null);
  const [open, setOpen] = useState(true);
  useEffect(() => {
    let live = true;
    api.ssoInfo().then((info) => {
      if (!live) return;
      setOpen(info.registration);
      if (info.enabled && info.url) setSso(info);
    }).catch(() => {});
    return () => { live = false; };
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(username.trim(), password);
      onDone();
    } catch (err) {
      // Never the engine's own words: "Load failed" under a password field reads like a typo.
      setError(isNetworkError(err) ? 'Could not reach the server. Check your connection, then try again.' : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const name = sso?.name ?? 'SSO';
  return (
    <AuthCard title="Sign in to Better News">
      {sso && (
        <>
          {/* A link: the server drives this round trip as a whole-page visit. */}
          <a className="dl-btn is-primary is-large is-wide" href={sso.url ?? undefined}>
            <Icon name="shield" />{/^(sign in|continue)/i.test(name) ? name : `Sign in with ${name}`}
          </a>
          <div className="dl-or">or use a password</div>
        </>
      )}
      {error && <div className="autherror"><Note tone="err" role="alert">{error}</Note></div>}
      <form onSubmit={submit}>
        <label className="dl-field">Username
          <input className="dl-input" name="username" autoComplete="username" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus required />
        </label>
        <label className="dl-field">Password
          <input className="dl-input" name="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        <button type="submit" className={sso ? 'dl-btn is-large' : 'dl-btn is-primary is-large'} disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <p className="last">{open ? <a className="dl-link" href="/register">Create an account</a> : 'No account? Ask the owner of this server.'}</p>
    </AuthCard>
  );
}
