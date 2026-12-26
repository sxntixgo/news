import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { BetterNewsClient } from '@shared/api';

import { normalizeBaseUrl } from '../../credentials';
import { Button, confirm, Field, Panel } from '../../ds';
import { describeError } from '../../errors';
import { useSession } from '../../session';

/** Which server this app reads from. Another one has its own accounts, so changing it signs out. */
export function Server() {
  const { baseUrl, changeServer } = useSession();
  const [draft, setDraft] = useState(baseUrl);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const url = normalizeBaseUrl(draft);

  const change = async () => {
    setChecking(true);
    setProblem(null);
    try {
      // Asked before signing out: a typing error must not cost the session.
      await new BetterNewsClient({ baseUrl: url }).ssoInfo();
      confirm('Use this server?', `You are signed out, and sign in again on ${url}.`, 'Use this server', () => changeServer(url));
    } catch (e: unknown) { setProblem(describeError(e)); }
    finally { setChecking(false); }
  };

  return (
    <Panel title="Server" sub={`In use: ${baseUrl}`}>
      <Field label="Server address" placeholder="news.example" autoCapitalize="none" autoCorrect={false} keyboardType="url" inputMode="url"
             value={draft} onChangeText={(v) => { setDraft(v); setProblem(null); }} error={problem} style={styles.space} />
      <Button variant="primary" disabled={checking || !url || url === baseUrl} onPress={() => void change()} style={styles.space}>{checking ? 'Checking…' : 'Use this server'}</Button>
    </Panel>
  );
}

const styles = StyleSheet.create({ space: { marginTop: 12 } });
