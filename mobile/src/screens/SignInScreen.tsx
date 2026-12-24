import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BetterNewsClient, type Me, type SsoInfo } from '@shared/api';

import { deviceLabel, ssoSignIn } from '../auth/sso';
import { Banner } from '../components/Banner';
import type { Credentials } from '../credentials';
import { normalizeBaseUrl, saveCredentials } from '../credentials';
import { describeError, isAuthFailure } from '../errors';
import { colors, font, radius, space } from '../theme';

// iOS reports no model to React Native (its type says so); Android does. The
// fallback belongs to deviceLabel, the cast to whoever reads Platform.
const DEVICE = deviceLabel((Platform as { model?: string }).model);

export function SignInScreen({
  initialBaseUrl,
  onSignedIn,
}: {
  initialBaseUrl: string;
  onSignedIn: (creds: Credentials, me: Me) => void;
}) {
  const insets = useSafeAreaInsets();
  const [baseUrl, setBaseUrl] = useState(initialBaseUrl);
  const [sso, setSso] = useState<SsoInfo | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [useToken, setUseToken] = useState(false);
  // Which action owns the spinners — one busy flag would stop the button the
  // reader did not press from looking dead too.
  const [pending, setPending] = useState<'password' | 'token' | 'sso' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signedInAs, setSignedInAs] = useState<string | null>(null);

  // The SSO button should not offer a sign-in the server has not configured,
  // and its label is the provider's own name. Asked when the URL field settles
  // (pressing anything blurs it first), never while keys are going down.
  function refreshSso() {
    const url = normalizeBaseUrl(baseUrl);
    if (!url) {
      setSso(null);
      return;
    }
    void new BetterNewsClient({ baseUrl: url })
      .ssoInfo()
      .then(setSso)
      .catch(() => setSso(null)); // an unreachable server shows no button, nothing more
  }

  // A URL already filled in (the last server used) never blurs, so ask once on
  // open too; otherwise the SSO button would stay hidden until the field is touched.
  useEffect(() => {
    refreshSso();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the initial URL
  }, []);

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
      setError('The server URL, username and password are all needed.');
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
      setError(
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
      setError('Enter the server URL first.');
      return;
    }
    setPending('sso');
    setError(null);
    setSignedInAs(null);
    try {
      const outcome = await ssoSignIn(url, DEVICE);
      if (outcome.kind === 'signed_in') await finishSignIn(url, outcome.token);
      else if (outcome.kind === 'error') setError(outcome.message);
      // `cancelled`: a dismissed browser tab is not news to the reader.
    } finally {
      setPending(null);
    }
  }

  async function submitToken() {
    const url = normalizeBaseUrl(baseUrl);
    const value = token.trim();
    if (!url || !value) {
      setError('Both the server URL and a token are needed.');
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
      setError(
        isAuthFailure(e)
          ? 'That token was rejected. Create a new one under Profile → API tokens.'
          : describeError(e),
      );
    } finally {
      setPending(null);
    }
  }

  const busy = pending !== null;

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + space.xl }]}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.heading}>Better News</Text>
        <Text style={styles.subheading}>Sign in to your server.</Text>

        {error ? <Banner message={error} onDismiss={() => setError(null)} /> : null}
        {signedInAs ? <Text style={styles.ok}>Signed in as {signedInAs}</Text> : null}

        <Text style={styles.label}>Server URL</Text>
        <TextInput
          value={baseUrl}
          onChangeText={setBaseUrl}
          placeholder="https://news.example"
          placeholderTextColor={colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          inputMode="url"
          style={styles.input}
          editable={!busy}
          onBlur={refreshSso}
        />

        {useToken ? (
          <>
            <Text style={styles.label}>API token</Text>
            <View style={styles.tokenRow}>
              <TextInput
                value={token}
                onChangeText={setToken}
                placeholder="bn_…"
                placeholderTextColor={colors.muted}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                secureTextEntry={!showToken}
                style={[styles.input, styles.flex]}
                editable={!busy}
              />
              <Pressable onPress={() => setShowToken((v) => !v)} hitSlop={8}>
                <Text style={styles.link}>{showToken ? 'Hide' : 'Show'}</Text>
              </Pressable>
            </View>

            <Pressable
              onPress={() => void submitToken()}
              disabled={busy}
              accessibilityRole="button"
              style={({ pressed }) => [styles.submit, (busy || pressed) && styles.submitPressed]}
            >
              {pending === 'token' ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text style={styles.submitLabel}>Sign in with token</Text>
              )}
            </Pressable>

            <Pressable onPress={() => setUseToken(false)} disabled={busy} hitSlop={8}>
              <Text style={styles.link}>Use your username instead</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text style={styles.label}>Username</Text>
            <TextInput
              value={username}
              onChangeText={setUsername}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="username"
              textContentType="username"
              style={styles.input}
              editable={!busy}
            />

            <Text style={styles.label}>Password</Text>
            <TextInput
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoComplete="current-password"
              textContentType="password"
              onSubmitEditing={() => void submitPassword()}
              style={styles.input}
              editable={!busy}
            />

            <Pressable
              onPress={() => void submitPassword()}
              disabled={busy}
              accessibilityRole="button"
              style={({ pressed }) => [styles.submit, (busy || pressed) && styles.submitPressed]}
            >
              {pending === 'password' ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text style={styles.submitLabel}>Sign in</Text>
              )}
            </Pressable>

            {sso?.enabled ? (
              <>
                <View style={styles.orRow}>
                  <View style={styles.orRule} />
                  <Text style={styles.or}>or</Text>
                  <View style={styles.orRule} />
                </View>
                <Pressable
                  onPress={() => void submitSso()}
                  disabled={busy}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.sso, (busy || pressed) && styles.submitPressed]}
                >
                  {pending === 'sso' ? (
                    <ActivityIndicator color={colors.accent} />
                  ) : (
                    <Text style={styles.ssoLabel}>Sign in with {sso.name ?? 'single sign-on'}</Text>
                  )}
                </Pressable>
              </>
            ) : null}

            <Pressable onPress={() => setUseToken(true)} disabled={busy} hitSlop={8}>
              <Text style={styles.link}>Use an API token instead</Text>
            </Pressable>
          </>
        )}

        <Text style={styles.hint}>
          The credential is kept in the device keychain, never in plain storage.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: space.lg, gap: space.xs, backgroundColor: colors.bg, flexGrow: 1 },
  heading: { fontSize: 28, fontWeight: '700', color: colors.text },
  subheading: { fontSize: font.small, color: colors.muted, marginBottom: space.lg },
  label: { fontSize: font.small, color: colors.muted, marginTop: space.md },
  input: {
    borderColor: colors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    padding: space.md,
    fontSize: font.body,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  tokenRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  link: { color: colors.accent, fontSize: font.small, marginTop: space.md },
  submit: {
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    padding: space.md,
    alignItems: 'center',
    marginTop: space.xl,
  },
  submitPressed: { opacity: 0.7 },
  submitLabel: { color: '#ffffff', fontSize: font.title, fontWeight: '600' },
  orRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginTop: space.lg,
  },
  orRule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  or: { color: colors.muted, fontSize: font.tiny },
  sso: {
    borderColor: colors.accent,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: space.md,
    alignItems: 'center',
    marginTop: space.sm,
  },
  ssoLabel: { color: colors.accent, fontSize: font.title, fontWeight: '600' },
  ok: { color: colors.active, fontSize: font.small, marginTop: space.sm },
  hint: { color: colors.muted, fontSize: font.tiny, marginTop: space.lg },
});
