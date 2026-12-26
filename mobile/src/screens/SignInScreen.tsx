import { useState } from 'react';
import { Image, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BetterNewsClient, type Me, type SsoInfo } from '@shared/api';

import { deviceLabel, ssoSignIn } from '../auth/sso';
import type { Credentials } from '../credentials';
import { normalizeBaseUrl, saveCredentials } from '../credentials';
import { Button, Field, Note, Panel, useDs } from '../ds';
import { describeError, isAuthFailure } from '../errors';

// iOS reports no model to React Native (its type says so); Android does. The
// fallback belongs to deviceLabel, the cast to whoever reads Platform.
const DEVICE = deviceLabel((Platform as { model?: string }).model);

type Way = 'password' | 'token' | 'sso';

export function SignInScreen({
  initialBaseUrl,
  onSignedIn,
}: {
  initialBaseUrl: string;
  onSignedIn: (creds: Credentials, me: Me) => void;
}) {
  const { colors, type } = useDs();
  const insets = useSafeAreaInsets();
  const [baseUrl, setBaseUrl] = useState(initialBaseUrl);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [useToken, setUseToken] = useState(false);
  // Which action owns the spinners — one busy flag would stop the button the
  // reader did not press from looking dead too.
  const [pending, setPending] = useState<Way | null>(null);
  const [error, setError] = useState<{ way: Way; message: string } | null>(null);
  const fail = (way: Way, message: string) => setError({ way, message });
  const [signedInAs, setSignedInAs] = useState<string | null>(null);

  /** Probe the new token before it reaches the keychain, then hand off. */
  async function finishSignIn(url: string, sessionToken: string) {
    const probe = new BetterNewsClient({ baseUrl: url, getToken: () => sessionToken });
    const me = await probe.me();
    setSignedInAs(me.username);
    const creds: Credentials = { baseUrl: url, token: sessionToken };
    await saveCredentials(creds);
    onSignedIn(creds, me);
  }

  async function submitPassword() {
    const url = normalizeBaseUrl(baseUrl);
    if (!url || !username.trim() || !password) {
      fail('password', 'Fill in the server address, your username and your password.');
      return;
    }
    setPending('password');
    setError(null);
    setSignedInAs(null);
    try {
      const answer = await new BetterNewsClient({ baseUrl: url }).loginMobile(
        username.trim(),
        password,
        DEVICE,
      );
      await finishSignIn(url, answer.token);
    } catch (e: unknown) {
      fail(
        'password',
        isAuthFailure(e)
          ? 'That username and password were not accepted.'
          : describeError(e),
      );
    } finally {
      setPending(null);
    }
  }

  async function submitSso() {
    const url = normalizeBaseUrl(baseUrl);
    if (!url) {
      fail('sso', 'Fill in the server address first.');
      return;
    }
    setPending('sso');
    setError(null);
    setSignedInAs(null);
    try {
      // The button is always offered; ask the server only now, so a lookup that
      // failed earlier (e.g. while iOS asked for local-network access) cannot
      // hide it. A server without SSO gets a plain message instead of a browser.
      let info: SsoInfo;
      try {
        info = await new BetterNewsClient({ baseUrl: url }).ssoInfo();
      } catch (e) {
        fail('sso', `Could not reach the server: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
      if (!info.enabled) {
        fail('sso', 'Single sign-on is not set up on this server. Use your username and password.');
        return;
      }
      const outcome = await ssoSignIn(url, DEVICE);
      if (outcome.kind === 'signed_in') await finishSignIn(url, outcome.token);
      else if (outcome.kind === 'error') fail('sso', outcome.message);
      // `cancelled`: a dismissed browser tab is not news to the reader.
    } catch (e: unknown) {
      fail('sso', describeError(e));
    } finally {
      setPending(null);
    }
  }

  async function submitToken() {
    const url = normalizeBaseUrl(baseUrl);
    const value = token.trim();
    if (!url || !value) {
      fail('token', 'Fill in the server address and the token.');
      return;
    }
    setPending('token');
    setError(null);
    setSignedInAs(null);
    try {
      // Validate before storing. A token that cannot answer /me is not worth
      // putting in the keychain, and the failure belongs on this screen where
      // the fields that caused it are still visible.
      await finishSignIn(url, value);
    } catch (e: unknown) {
      fail(
        'token',
        isAuthFailure(e)
          ? 'That token was not accepted. Make a new one on the web, under Settings, Profile, Devices.'
          : describeError(e),
      );
    } finally {
      setPending(null);
    }
  }

  const busy = pending !== null;
  const label = (kind: typeof pending, words: string) => (pending === kind ? 'Signing in…' : words);

  /** What went wrong belongs with the fields that caused it. */
  const problem = (kind: Way) => error?.way === kind && <Note tone="error">{error.message}</Note>;

  return (
    <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" style={{ backgroundColor: colors.ground }}
                contentContainerStyle={[styles.content, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}>
      <Image source={require('../../assets/mark.png')} style={styles.mark} accessible={false} />
      <Text accessibilityRole="header" style={[type.phoneTitle, styles.center, { color: colors.text }]}>Sign in to Better News</Text>
      {signedInAs && <Note tone="ok">{`Signed in as ${signedInAs}`}</Note>}

      <Panel title="Server">
        <View style={styles.section}>
          <Field label="Server address" placeholder="news.example" autoCapitalize="none" autoCorrect={false} keyboardType="url" inputMode="url" editable={!busy}
                 value={baseUrl} onChangeText={setBaseUrl} />
        </View>
      </Panel>

      <Panel title="Single sign-on">
        <View style={styles.section}>
          {problem('sso')}
          <Button variant="primary" large full icon="shield" disabled={busy} onPress={() => void submitSso()}>{label('sso', 'Sign in with SSO')}</Button>
        </View>
      </Panel>

      {useToken ? (
        <Panel title="Token">
          <View style={styles.section}>
            {problem('token')}
            <Field label="Token" placeholder="bn_…" autoCapitalize="none" autoCorrect={false} autoComplete="off" secureTextEntry={!showToken} editable={!busy} value={token} onChangeText={setToken}
                   hint="Make one on the web, under Settings, Profile, Devices."
                   trailing={<Button variant="quiet" label={showToken ? 'Hide token' : 'Show token'} onPress={() => setShowToken((v) => !v)}>{showToken ? 'Hide' : 'Show'}</Button>} />
            <Button large full disabled={busy} onPress={() => void submitToken()}>{label('token', 'Sign in with the token')}</Button>
            <Button variant="quiet" full disabled={busy} onPress={() => setUseToken(false)}>Use your username instead</Button>
          </View>
        </Panel>
      ) : (
        <Panel title="Username and password">
          <View style={styles.section}>
            {problem('password')}
            <Field label="Username" autoCapitalize="none" autoCorrect={false} autoComplete="username" textContentType="username" editable={!busy} value={username} onChangeText={setUsername} />
            <Field label="Password" secureTextEntry autoComplete="current-password" textContentType="password" editable={!busy} value={password} onChangeText={setPassword}
                   returnKeyType="go" onSubmitEditing={() => void submitPassword()} />
            <Button large full disabled={busy} onPress={() => void submitPassword()}>{label('password', 'Sign in')}</Button>
            <Button variant="quiet" full disabled={busy} onPress={() => setUseToken(true)}>Use a token instead</Button>
          </View>
        </Panel>
      )}
      <Text style={[type.phoneSmall, styles.center, { color: colors.textMuted }]}>No account? Ask the owner of this server.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, justifyContent: 'center', width: '100%', maxWidth: 464, alignSelf: 'center', paddingHorizontal: 16, gap: 14 },
  mark: { width: 64, height: 64, borderRadius: 16, alignSelf: 'center' },
  center: { textAlign: 'center' },
  section: { gap: 14, paddingTop: 10, paddingBottom: 4 },
});
