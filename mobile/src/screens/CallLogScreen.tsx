import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { OllamaCall, OllamaLog } from '@shared/api';

import { callLogText, isLongCallText, queueLabel } from '../admin';
import { describeError } from '../errors';
import { useSession } from '../session';
import type { AppColors } from '../theme';
import { font, radius, space, useColors } from '../theme';

/** iOS has no family named "monospace"; Menlo is the one that ships. */
const monoFamily = Platform.select({ ios: 'Menlo', default: 'monospace' }) as string;

/**
 * What was actually sent to Ollama and what came back — the web call log on the
 * phone, same controls in the same order.
 *
 * Off by default and bounded to the most recent `keep`: a busy pipeline would
 * otherwise fill storage with prompts. Both sides of an opened call show as they
 * were logged; a long one starts at the head, because that is where a malformed
 * prompt shows up, and "Show all" adds the rest — where a reasoning model has put
 * its answer.
 */
export function CallLogScreen() {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { client } = useSession();
  const [data, setData] = useState<OllamaLog | null>(null);
  const [failedOnly, setFailedOnly] = useState(false);
  // One call open at a time, as on the web; "Show all" belongs to that one.
  const [openId, setOpenId] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    (failed: boolean) => {
      client
        .ollamaLog(failed)
        .then(setData)
        .catch((e: unknown) => setError(describeError(e)));
    },
    [client],
  );
  useEffect(() => void load(failedOnly), [load, failedOnly]);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
    } catch (e: unknown) {
      setError(describeError(e));
    }
    // A call that failed halfway can still have moved the server.
    load(failedOnly);
  }

  function toggleCall(call: OllamaCall) {
    setOpenId(openId === call.id ? null : call.id);
    setShowAll(false);
  }

  return (
    <ScrollView contentContainerStyle={styles.content}>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!data ? (
        <Text style={styles.muted}>Loading…</Text>
      ) : (
        <>
          <Toggle
            label={`Record calls (keeps the most recent ${data.keep})`}
            on={data.enabled}
            onPress={(enabled) => void run(() => client.setOllamaLog(enabled))}
          />

          {/* An empty log means either no calls are being made or none are needed.
              The queue is what tells them apart. */}
          <Text style={styles.muted}>
            {data.summary.total} recorded, {data.summary.failed} failed. Queue:{' '}
            {queueLabel(data.queue) || 'empty'}.
            {data.last_run ? ` Last run ${data.last_run.slice(0, 16).replace('T', ' ')}.` : ''}
          </Text>

          <Toggle label="Failures only" on={failedOnly} onPress={setFailedOnly} />
          <Pressable
            onPress={() =>
              Alert.alert('Clear the log?', 'Clear the whole log?', [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Clear',
                  style: 'destructive',
                  onPress: () => void run(() => client.clearOllamaLog()),
                },
              ])
            }
            accessibilityRole="button"
            style={({ pressed }) => [styles.buttonOutlineDanger, pressed && styles.pressedRow]}
          >
            <Text style={styles.buttonDangerLabel}>Clear</Text>
          </Pressable>

          {data.calls.length === 0 ? (
            <Text style={styles.muted}>
              {data.enabled ? 'Nothing recorded yet.' : 'Recording is off.'}
            </Text>
          ) : null}

          {data.calls.map((call) => {
            const open = openId === call.id;
            const sent = call.request_preview ?? '';
            const received = call.response_preview ?? '';
            return (
              <View key={call.id} style={styles.card}>
                <Pressable
                  onPress={() => toggleCall(call)}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.summary, pressed && styles.pressedRow]}
                >
                  <Text style={[styles.text, !call.ok && styles.callFailed]}>
                    {(call.at ?? '').slice(11, 19)} · {call.action} · {call.model}
                    {' · '}
                    {call.ok ? `${call.duration_ms}ms` : (call.error ?? `HTTP ${call.status_code}`)}
                  </Text>
                </Pressable>

                {open ? (
                  <View style={styles.detail}>
                    <Text style={styles.sectionHeading}>Sent</Text>
                    <Text selectable style={styles.pre}>
                      {callLogText(sent, showAll)}
                    </Text>
                    <Text style={styles.sectionHeading}>Received</Text>
                    {received ? (
                      <Text selectable style={styles.pre}>
                        {callLogText(received, showAll)}
                      </Text>
                    ) : (
                      <Text style={styles.muted}>(nothing)</Text>
                    )}
                    {isLongCallText(sent) || isLongCallText(received) ? (
                      <Pressable
                        onPress={() => setShowAll(!showAll)}
                        accessibilityRole="button"
                        style={({ pressed }) => [styles.showAll, pressed && styles.pressedRow]}
                      >
                        <Text style={styles.link}>{showAll ? 'Show less' : 'Show all'}</Text>
                      </Pressable>
                    ) : null}
                    {call.error ? <Text style={styles.error}>{call.error}</Text> : null}
                  </View>
                ) : null}
              </View>
            );
          })}
        </>
      )}
    </ScrollView>
  );
}

/** One of the two checkboxes the web shows — a row to tap, ✓ when on. */
function Toggle({
  label,
  on,
  onPress,
}: {
  label: string;
  on: boolean;
  onPress: (next: boolean) => void;
}) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  return (
    <Pressable
      onPress={() => onPress(!on)}
      accessibilityRole="button"
      accessibilityState={{ checked: on }}
      style={({ pressed }) => [styles.toggle, pressed && styles.pressedRow]}
    >
      <Text style={styles.text}>{label}</Text>
      {on ? <Text style={styles.muted}>✓</Text> : null}
    </Pressable>
  );
}

function makeStyles(c: AppColors) {
  return StyleSheet.create({
    content: { padding: space.lg, gap: space.md, paddingBottom: space.xl * 2 },
    text: { flex: 1, fontSize: font.body, color: c.ink },
    muted: { fontSize: font.small, color: c.inkMuted },
    link: { color: c.accent, fontSize: font.small },
    error: { fontSize: font.small, color: c.danger },
    callFailed: { color: c.danger },
    toggle: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      paddingVertical: space.sm,
    },
    summary: { paddingRight: space.sm },
    pressedRow: { opacity: 0.7 },
    card: {
      gap: space.xs,
      paddingVertical: space.md,
      borderBottomColor: c.hairlineStrong,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    detail: { gap: space.xs, marginTop: space.sm },
    sectionHeading: { fontSize: font.small, fontWeight: '700', color: c.inkSecondary },
    pre: {
      fontFamily: monoFamily,
      fontSize: font.tiny,
      color: c.inkBody,
      backgroundColor: c.surface,
      borderRadius: radius.sm,
      padding: space.sm,
      overflow: 'hidden',
    },
    showAll: { alignSelf: 'flex-start' },
    buttonOutlineDanger: {
      alignSelf: 'flex-start',
      borderColor: c.danger,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
    },
    buttonDangerLabel: { color: c.danger, fontSize: font.small },
  });
}
