/**
 * The pure half of phone sign-in: the PKCE pair, the redirect parser and the
 * URL the system browser is asked to open. The flow around them (WebBrowser,
 * fetch) cannot run under Jest — React 19 + @testing-library render nothing
 * here either — so exactly like `logic.test.ts`, what is pinned below is the
 * part that decides *what* happens.
 */
import { createPkce } from '../auth/pkce';
import { deviceLabel, redirectParams, ssoStartUrl } from '../auth/sso';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';

// The Jest fake in jest.setup.js hashes with Node's crypto; taking its HEX form
// and converting here checks pkce.ts's hashing choice (of the *verifier*) and
// its base64url conversion through an independent path.
const b64urlFromHex = (hex: string) => {
  let binary = '';
  for (let i = 0; i < hex.length; i += 2) binary += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

describe('PKCE pair', () => {
  it('makes a 43-character base64url verifier from 32 random bytes', async () => {
    const { verifier } = await createPkce();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("makes the challenge base64url(SHA-256(verifier)) — what the server's S256 check recomputes", async () => {
    const { verifier, challenge } = await createPkce();
    expect(challenge).toBe(b64urlFromHex(await digestStringAsync(CryptoDigestAlgorithm.SHA256, verifier)));
    // The server refuses to start the flow unless it is exactly 43 characters.
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('never reuses a verifier', async () => {
    const a = await createPkce();
    const b = await createPkce();
    expect(a.verifier).not.toBe(b.verifier);
  });
});

describe('SSO start URL', () => {
  const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'; // RFC 7636 B.1, 43 chars

  it('is the HTML route with client=mobile and the challenge', () => {
    expect(ssoStartUrl('https://news.example', CHALLENGE)).toBe(
      'https://news.example/login/sso?client=mobile&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('refuses a challenge the server would refuse, before opening any browser', () => {
    expect(() => ssoStartUrl('https://news.example', 'too-short')).toThrow();
    // Padding survives base64url-ised as "=" — the server wants it stripped.
    expect(() => ssoStartUrl('https://news.example', `${CHALLENGE}=`)).toThrow();
  });
});

describe('redirect parser', () => {
  const URI = 'betternews://auth';

  it('takes the code from exactly our redirect URI', () => {
    expect(redirectParams(`${URI}?code=Zg-T_x.~q1`, URI)).toEqual({ code: 'Zg-T_x.~q1' });
  });

  it('takes the error code when the provider refused', () => {
    expect(redirectParams(`${URI}?error=access_denied`, URI)).toEqual({
      error: 'access_denied',
    });
  });

  it('rejects a URL that merely starts with the redirect URI', () => {
    // `betternews://auth.evil/...` must not deliver a code.
    expect(redirectParams(`${URI}.evil/x?code=stolen`, URI)).toBeNull();
  });

  it('rejects anything appended that is not a query or fragment', () => {
    expect(redirectParams(`${URI}/extra?code=x`, URI)).toBeNull();
  });

  it('drops the fragment and decodes percent-escapes, first value winning', () => {
    const params = redirectParams(`${URI}?code=a%2Fb&x=1&code=2#frag`, URI);
    expect(params).toEqual({ code: 'a/b', x: '1' });
  });

  it('rejects malformed percent-encoding instead of guessing', () => {
    expect(redirectParams(`${URI}?code=%zz`, URI)).toBeNull();
  });

  it('accepts the bare redirect URI with no query at all', () => {
    expect(redirectParams(URI, URI)).toEqual({});
  });
});

describe('device label', () => {
  it('names the device from what the platform reports', () => {
    expect(deviceLabel('iPhone 15 Pro')).toBe('iPhone 15 Pro');
  });

  it('falls back to iPhone when the platform reports no model', () => {
    // Android always reports a model, so this is the iOS/web edge.
    expect(deviceLabel(undefined)).toBe('iPhone');
    expect(deviceLabel('   ')).toBe('iPhone');
  });

  it("never sends more than the 64 characters the server keeps", () => {
    expect(deviceLabel('x'.repeat(100))).toHaveLength(64);
  });
});
