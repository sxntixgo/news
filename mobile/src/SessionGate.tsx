import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';

import type { BetterNewsClient, Me } from '@shared/api';

import { createClient } from './api';
import type { Credentials } from './credentials';
import { clearCredentials, loadBaseUrl, loadCredentials, saveBaseUrl } from './credentials';
import { Button, Empty, useDs } from './ds';
import { isAuthFailure } from './errors';
import { forgetLast, keepLast, readLast } from './lastList';
import { hydratePreferences } from './preferences';
import { SignInScreen } from './screens/SignInScreen';
import type { Session } from './session';
import { SessionProvider } from './session';

/** `offline`: there is a stored session, but the server does not answer and no articles were kept. */
type Phase = 'loading' | 'offline' | 'signed-out' | 'signed-in';

/** Restores the session, signs in, and only then shows the app. */
export function SessionGate({ children }: { children: ReactNode }) {
  const { colors, mode } = useDs();
  const [phase, setPhase] = useState<Phase>('loading');
  const [session, setSession] = useState<Session | null>(null);
  // The sign-in screen comes back with it filled in.
  const [lastBaseUrl, setLastBaseUrl] = useState('');

  // The live session's client, for the sign-out below: `signOut` is captured by
  // a long-lived client and must not close over any render's state.
  const sessionClient = useRef<BetterNewsClient | null>(null);

  const signOut = useCallback(() => {
    setSession(null);
    setPhase('signed-out');
    // End the server-side session too, or "sign out" only forgets the token
    // locally while the session row stays valid for its full idle window. The
    // client still holds the token in memory after the keychain entry goes, so
    // clearing first is safe; a failure (offline, already-dead session) is
    // ignored — the local sign-out must happen either way. Taken from a ref and
    // nulled first so a 401 on this very call cannot bounce back into a second
    // logout through `onAuthFailure`.
    const client = sessionClient.current;
    sessionClient.current = null;
    void clearCredentials();
    forgetLast();
    if (client) void client.logout().catch(() => undefined);
  }, []);

  // The client is built once and outlives the render that built it, so it must
  // not close over that render's `signOut`.
  const signOutRef = useRef(signOut);
  signOutRef.current = signOut;

  const beginSession = useCallback((creds: Credentials, me: Me) => {
    const client = createClient(creds, () => signOutRef.current());
    sessionClient.current = client;
    setSession({
      client,
      me,
      baseUrl: creds.baseUrl,
      signOut: () => signOutRef.current(),
      // The token is of the old server, and must never reach the new one.
      changeServer: (baseUrl) => {
        signOutRef.current();
        setLastBaseUrl(baseUrl);
        void saveBaseUrl(baseUrl);
      },
    });
    setLastBaseUrl(creds.baseUrl);
    setPhase('signed-in');
  }, []);

  const signedIn = useCallback((creds: Credentials, me: Me) => {
    forgetLast(); // maybe another person's, or another server's
    void keepLast({ me });
    beginSession(creds, me);
  }, [beginSession]);

  const [tries, setTries] = useState(0);
  useEffect(() => {
    let alive = true;
    setPhase('loading');
    void (async () => {
      // The stored display preferences before the first paint of anything that
      // reads them — a list that renders comfortable and then jumps to compact
      // is the same flash the web's three theme blocks exist to prevent.
      await hydratePreferences();
      const [creds, baseUrl] = await Promise.all([loadCredentials(), loadBaseUrl()]);
      if (!alive) return;
      setLastBaseUrl(baseUrl);
      if (!creds) {
        setPhase('signed-out');
        return;
      }
      try {
        // Confirm the stored token still works rather than opening a list that
        // would 401 a moment later.
        const probe = createClient(creds, () => signOutRef.current());
        const me = await probe.me();
        if (!alive) return;
        void keepLast({ me });
        beginSession(creds, me);
      } catch (e: unknown) {
        if (!alive) return;
        // A revoked token is cleared; a server that is merely unreachable keeps
        // its credentials, and the reader can try again.
        const revoked = isAuthFailure(e);
        if (revoked) {
          await clearCredentials();
          forgetLast();
        }
        const last = readLast();
        if (!alive) return;
        if (last?.articles.length) beginSession(creds, last.me);
        else setPhase(revoked ? 'signed-out' : 'offline');
      }
    })();
    return () => {
      alive = false;
    };
  }, [beginSession, tries]);

  return (
    <>
      {/* The *chosen* theme decides, so "auto" would be wrong on a light phone running dark. */}
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <View style={[styles.root, { backgroundColor: colors.ground }]}>
        {phase === 'loading' ? (
          <ActivityIndicator style={styles.root} color={colors.accentText} accessibilityLabel="Loading" />
        ) : phase === 'offline' ? (
          <View style={styles.offline}>
            <Empty icon="server" title="Can't reach your server" action={
              <View style={styles.offlineActions}>
                <Button variant="primary" full onPress={() => setTries((n) => n + 1)}>Try again</Button>
                <Button variant="quiet" full onPress={() => setPhase('signed-out')}>Use another server</Button>
              </View>
            }>{`${lastBaseUrl} does not answer. You are still signed in.`}</Empty>
          </View>
        ) : phase === 'signed-in' && session ? (
          <SessionProvider value={session}>
            {children}
          </SessionProvider>
        ) : (
          <SignInScreen initialBaseUrl={lastBaseUrl} onSignedIn={signedIn} />
        )}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  offline: { flex: 1, justifyContent: 'center' },
  offlineActions: { gap: 8, paddingTop: 12, minWidth: 240 },
});
