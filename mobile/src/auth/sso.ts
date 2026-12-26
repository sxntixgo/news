import * as WebBrowser from 'expo-web-browser';

import { BetterNewsClient } from '@shared/api';

import { describeError } from '../errors';
import { createPkce } from './pkce';

/**
 * The private scheme app.config.ts registers for this app. The server's mobile
 * SSO callback redirects the browser here with `?code=…`; nothing else may.
 */
export const SSO_REDIRECT_URI = 'betternews://auth';

/**
 * The URL the system browser opens to start an SSO sign-in. It is an HTML
 * route, not `/api/v1` — the server drives the provider from there and only
 * ever answers the app through the redirect URI. A challenge that is not 43
 * base64url characters is refused here rather than sent: the server refuses it
 * too, but after the reader has already logged into Authentik in a browser
 * window this app cannot close quietly.
 */
export function ssoStartUrl(baseUrl: string, challenge: string): string {
  if (!/^[A-Za-z0-9_-]{43}$/.test(challenge)) {
    throw new Error('code_challenge must be 43 base64url characters');
  }
  return `${baseUrl}/login/sso?client=mobile&code_challenge=${encodeURIComponent(challenge)}`;
}

/**
 * The query of a redirect result, or null when the URL is not our redirect URI.
 * Parsed by hand: React Native's URL support for custom schemes is patchy, and
 * this is the one place a code is accepted from — prefix matching alone would
 * take `betternews://auth.evil/?code=…` as well.
 */
export function redirectParams(
  resultUrl: string,
  redirectUri: string,
): Record<string, string> | null {
  if (!resultUrl.startsWith(redirectUri)) return null;
  const rest = resultUrl.slice(redirectUri.length);
  if (rest !== '' && !/^[?#]/.test(rest)) return null;
  const query = rest.startsWith('?') ? rest.slice(1).split('#')[0] ?? '' : '';

  const params: Record<string, string> = {};
  for (const pair of query.split('&')) {
    if (!pair) continue;
    const [rawKey, rawValue = ''] = pair.split('=');
    try {
      const key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
      if (!(key in params)) params[key] = decodeURIComponent(rawValue.replace(/\+/g, ' '));
    } catch {
      return null; // malformed percent-encoding: not something our server sent
    }
  }
  return params;
}

/** What the session row will say about this device ("phone: iPhone 15 Pro"). */
export function deviceLabel(model: string | undefined): string {
  const trimmed = (model ?? '').trim();
  // The server truncates at 64 runes; saying so here keeps one long device name
  // from looking different in the session list than the app wrote.
  return (trimmed || 'iPhone').slice(0, 64);
}

/**
 * `signed_in` carries the bearer token; `cancelled` is a dismissed browser tab
 * — not an error and says nothing to the reader; `error` carries a message for
 * the banner.
 */
export type SsoOutcome =
  | { kind: 'signed_in'; token: string }
  | { kind: 'cancelled' }
  | { kind: 'error'; message: string };

/**
 * Authentik sign-in with app-side PKCE. The code is taken only from this
 * session's own result URL, so a `betternews://auth?code=…` link fired at the
 * app by anything else cannot start a login, and the verifier never leaves
 * this function — it goes to the exchange endpoint, never into the browser.
 */
export async function ssoSignIn(baseUrl: string, device: string): Promise<SsoOutcome> {
  let verifier: string;
  let url: string;
  try {
    const pair = await createPkce();
    verifier = pair.verifier;
    url = ssoStartUrl(baseUrl, pair.challenge);
  } catch (e: unknown) {
    return { kind: 'error', message: describeError(e) };
  }

  const session = await WebBrowser.openAuthSessionAsync(url, SSO_REDIRECT_URI);
  if (session.type !== 'success') return { kind: 'cancelled' };

  const params = redirectParams(session.url, SSO_REDIRECT_URI);
  if (!params) return { kind: 'error', message: 'The sign-in result came from somewhere else.' };
  // The server sends `?error=<short code>` when its own leg failed.
  if (params.error === 'sso_off') return { kind: 'error', message: 'This account is turned off. Ask the admin.' };
  if (params.error) return { kind: 'error', message: `Sign-in failed (${params.error}).` };
  if (!params.code) return { kind: 'error', message: 'The sign-in result carried no code.' };

  try {
    // No token yet — the exchange endpoint is public, and the code plus the
    // verifier are what prove this app started the flow.
    const client = new BetterNewsClient({ baseUrl });
    const answer = await client.ssoExchange(params.code, verifier, device);
    return { kind: 'signed_in', token: answer.token };
  } catch (e: unknown) {
    return { kind: 'error', message: describeError(e) };
  }
}
