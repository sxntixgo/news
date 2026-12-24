import * as Crypto from 'expo-crypto';

const base64url = (base64: string) =>
  base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * RFC 7636 PKCE pair for the SSO flow. The verifier is 32 random bytes written
 * as base64url — 43 characters carrying 256 bits, exactly the shape the server
 * demands of an S256 `code_challenge`. The challenge is the unpadded base64url
 * of SHA-256(verifier); the exchange endpoint recomputes it from the verifier
 * and refuses a pair that does not match, so a code stolen from the redirect
 * URI is useless without this function's local copy of the verifier.
 */
export async function createPkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64url(btoa(String.fromCharCode(...Crypto.getRandomBytes(32))));
  const digest = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    verifier,
    { encoding: Crypto.CryptoEncoding.BASE64 },
  );
  return { verifier, challenge: base64url(digest) };
}
