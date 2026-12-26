import * as SecureStore from 'expo-secure-store';

/** Where the server is, and the bearer token for it. */
export interface Credentials {
  baseUrl: string;
  token: string;
}

// A token is a password. SecureStore puts it in the iOS keychain and the
// Android keystore; AsyncStorage would leave it in cleartext on disk, readable
// by anything with a backup of the device.
const BASE_URL_KEY = 'betternews.base_url';
const TOKEN_KEY = 'betternews.token';

/** An IP address, a name without a dot, or a name that only the home network knows. */
const AT_HOME = /^([^./:]+|[^/:]+\.(local|lan)|\d+(\.\d+){3})(:\d+)?(\/|$)/i;

/**
 * Accepts what a person actually types. `BetterNewsClient` appends `/api/v1`
 * itself, so a base URL that already carries it would produce `/api/v1/api/v1`
 * and a 404 that looks like a bad token.
 */
export function normalizeBaseUrl(input: string): string {
  let url = input.trim();
  if (!url) return '';
  // A phone reaches a name only over https; an address in the house seldom has a certificate.
  if (!/^https?:\/\//i.test(url)) url = `${AT_HOME.test(url) ? 'http' : 'https'}://${url}`;
  url = url.replace(/\/+$/, '');
  url = url.replace(/\/api\/v1$/i, '');
  return url;
}

export async function loadCredentials(): Promise<Credentials | null> {
  const [baseUrl, token] = await Promise.all([
    SecureStore.getItemAsync(BASE_URL_KEY),
    SecureStore.getItemAsync(TOKEN_KEY),
  ]);
  if (!baseUrl || !token) return null;
  return { baseUrl, token };
}

/** The server of the last session: it stays after signing out, to sign in there again. */
export async function loadBaseUrl(): Promise<string> {
  return (await SecureStore.getItemAsync(BASE_URL_KEY)) ?? '';
}

export async function saveBaseUrl(baseUrl: string): Promise<void> {
  await SecureStore.setItemAsync(BASE_URL_KEY, baseUrl);
}

export async function saveCredentials(creds: Credentials): Promise<void> {
  await Promise.all([
    SecureStore.setItemAsync(BASE_URL_KEY, creds.baseUrl),
    SecureStore.setItemAsync(TOKEN_KEY, creds.token),
  ]);
}

/** Forgets the token. The address is not a secret, and typing it again is pure friction. */
export async function clearCredentials(): Promise<void> {
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}
