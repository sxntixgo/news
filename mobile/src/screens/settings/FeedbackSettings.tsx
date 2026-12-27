import { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import type { FeedbackSettings as View, FeedbackSettingsPatch } from '@shared/api';
import { Button, Field, Note, Panel, SwitchRow, useDs, useToast } from '../../ds';
import { describeError } from '../../errors';
import { useLoad } from '../../hooks/useLoad';
import { useSession } from '../../session';

/**
 * Settings, Feedback for admins (the web's Settings, Feedback): the todo app's feedback address, the
 * key (write-only), the list that receives it and the switch the server enforces. `onChanged` lets
 * Settings show or hide Send feedback at once.
 */
export function FeedbackSettings({ onChanged }: { onChanged?: () => void }) {
  const { client } = useSession();
  const { colors, type } = useDs();
  const toast = useToast();
  const { data, setData, error, reload } = useLoad(() => client.feedbackSettings());
  const [form, setForm] = useState({ enabled: false, url: '', key: '', list: '', forget: false });
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data) setForm({ enabled: data.enabled, url: data.url, key: '', list: data.list ?? '', forget: false });
  }, [data]);

  const save = async () => {
    const patch: FeedbackSettingsPatch = { enabled: form.enabled, url: form.url.trim(), list: form.list.trim() };
    if (form.key.trim()) patch.key = form.key.trim(); // empty keeps the saved one
    else if (form.forget) patch.key = '';
    setBusy(true);
    setProblem(null);
    try {
      const saved: View = await client.saveFeedbackSettings(patch);
      setData(saved);
      onChanged?.();
      toast(saved.enabled ? 'Saved. The Feedback button is on.' : 'Saved. Feedback is off.');
    } catch (e: unknown) {
      setProblem(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const locked = !!data && !data.available;
  const set = (key: 'url' | 'key' | 'list') => (text: string) => setForm((f) => ({ ...f, [key]: text }));
  return (
    <Panel title="Feedback" loading={!data} error={error} onRetry={() => void reload()}
           sub="What people send becomes a task in the key owner's todo list, with their screenshots.">
      {data && (
        <>
          {locked && <Note tone="warn">{data.unavailable_reason}</Note>}
          {data.key_unreadable && <Note tone="error" title="The API key has to be entered again">The server's own secret changed since it was saved.</Note>}
          {data.source === 'env' && !locked && (
            <Text style={[type.phoneSmall, styles.space, { color: colors.textMuted }]}>These values come from the server's environment. What you save here is used instead, from then on.</Text>
          )}
          <SwitchRow first label="Send feedback" hint="Off hides the Feedback button and the server refuses what is sent" value={form.enabled} onChange={(enabled) => setForm((f) => ({ ...f, enabled }))} />
          <Field label="Feedback server" editable={!locked} value={form.url} onChangeText={set('url')} autoCapitalize="none" autoCorrect={false} keyboardType="url"
                 placeholder="https://todo.example.com/api/v1/feedback" hint="The todo app's feedback address, ending in /api/v1/feedback." style={styles.space} />
          <Field label="API key" editable={!locked} value={form.key} onChangeText={set('key')} secureTextEntry autoCapitalize="none" autoCorrect={false}
                 placeholder={data.key_set ? 'Saved' : ''} hint={data.key_set ? 'Leave empty to keep the saved one.' : 'A todo API token with only the feedback scope. Stored encrypted, and never shown again.'} style={styles.space} />
          <Field label="List" editable={!locked} value={form.list} onChangeText={set('list')} maxLength={100} placeholder="Feedback"
                 hint="The todo list that receives it, made if missing. Empty: Feedback. A key limited to one list in todo sends there instead." style={styles.space} />
          {data.key_set && <SwitchRow label="Remove the saved key" hint="Turn feedback off first" value={form.forget} onChange={(forget) => setForm((f) => ({ ...f, forget }))} />}
          {problem && <Note tone="error">{problem}</Note>}
          <Button variant="primary" disabled={locked || busy} onPress={() => void save()} style={styles.space}>Save</Button>
        </>
      )}
    </Panel>
  );
}

const styles = StyleSheet.create({ space: { marginTop: 12 } });
