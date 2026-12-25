import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { OllamaCall, OllamaLog } from '@shared/api';

import { callLogText, isLongCallText, queueLabel } from '../../admin';
import { Button, Card, confirm, Empty, Fold, Icon, Loading, Mono, Note, PageHead, SwitchRow, useDs, useToast } from '../../ds';
import { describeError } from '../../errors';
import { useSession } from '../../session';

/** What was sent to the model and what came back. Off by default and kept short, or a busy server would fill the disk with prompts. */
export function ModelLog({ onBack }: { onBack: () => void }) {
  const { colors, type } = useDs();
  const { client } = useSession();
  const toast = useToast();
  const [data, setData] = useState<OllamaLog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failedOnly, setFailedOnly] = useState(false);
  const load = useCallback(async () => {
    try { setData(await client.ollamaLog(failedOnly)); setError(null); } catch (e: unknown) { setError(describeError(e)); }
  }, [client, failedOnly]);
  useEffect(() => { void load(); }, [load]);
  const run = async (fn: () => Promise<unknown>, done: string) => {
    try { await fn(); toast(done); } catch (e: unknown) { toast(describeError(e), 'error'); }
    await load();
  };

  return (
    <>
      <PageHead title="Model log" note={data ? `${data.summary.total} calls, ${data.summary.failed} failed` : undefined} back={{ label: 'Server', onPress: onBack }}>
        {!!data?.calls.length && (
          <Button icon="trash" style={{ backgroundColor: colors.surface }} onPress={() => confirm('Clear the whole log?', "This can't be undone.", 'Clear log', () => void run(() => client.clearOllamaLog(), 'Cleared the log.'))}>Clear log</Button>
        )}
      </PageHead>
      {error && <Note tone="error" title="Could not load the log." action={<Button onPress={() => void load()}>Try again</Button>}>{error}</Note>}
      {!data ? !error && <Card><Loading rows={4} height={32} /></Card> : (
        <>
          <Card style={styles.switches}>
            <SwitchRow first label="Record calls" hint={`Keeps the last ${data.keep}`} value={data.enabled} onChange={(on) => void run(() => client.setOllamaLog(on), on ? 'Recording calls.' : 'Stopped recording.')} />
            <SwitchRow label="Only failed calls" value={failedOnly} onChange={setFailedOnly} />
            {/* An empty log means no calls are made, or none are needed. The queue tells them apart. */}
            <Text style={[type.phoneSmall, styles.queue, { color: colors.textMuted }]}>
              {`Queue: ${queueLabel(data.queue) || 'empty'}.${data.last_run ? ` Last run ${data.last_run.slice(0, 16).replace('T', ' ')}.` : ''}`}
            </Text>
          </Card>
          <Card style={styles.switches}>
            {data.calls.length === 0
              ? <Empty icon="logs" title={data.enabled ? 'No calls yet' : 'Recording is off'}>{data.enabled ? 'They show up here as they happen.' : 'Turn it on to see the next calls.'}</Empty>
              : data.calls.map((call, i) => <Call key={call.id} call={call} first={i === 0} />)}
          </Card>
        </>
      )}
    </>
  );
}

function Call({ call, first }: { call: OllamaCall; first: boolean }) {
  const { colors } = useDs();
  const [all, setAll] = useState(false);
  const sent = call.request_preview ?? '';
  const received = call.response_preview ?? '';
  const result = call.ok ? `${call.duration_ms} ms` : `Failed: ${call.error ?? `HTTP ${call.status_code}`}`;
  return (
    <Fold first={first} title={call.action ?? 'Call'} note={`${(call.at ?? '').slice(11, 19)}, ${call.model}. ${result}`}
          lead={<Icon name={call.ok ? 'check' : 'warn'} color={call.ok ? colors.success : colors.error} size={20} />}>
      <View style={styles.call}>
        <Mono title="Sent">{callLogText(sent, all)}</Mono>
        <Mono title="Received">{received ? callLogText(received, all) : 'Nothing'}</Mono>
        {(isLongCallText(sent) || isLongCallText(received)) && <Button onPress={() => setAll((v) => !v)}>{all ? 'Show less' : 'Show all'}</Button>}
      </View>
    </Fold>
  );
}

const styles = StyleSheet.create({
  switches: { paddingVertical: 6 },
  queue: { paddingBottom: 10 },
  call: { gap: 12 },
});
