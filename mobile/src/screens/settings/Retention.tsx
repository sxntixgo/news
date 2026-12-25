import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { plural } from '../../article';
import { Button, confirm, Field, Panel, Row, SwitchRow, useToast } from '../../ds';
import { describeError } from '../../errors';
import { useLoad } from '../../hooks/useLoad';
import { useSession } from '../../session';
import { parseRetentionDays } from '../../settings';

/** How long articles are kept. Off until someone turns it on: the first run would delete nearly everything. */
export function Retention({ onChanged }: { onChanged: () => void }) {
  const { client } = useSession();
  const toast = useToast();
  const { data, setData, error, reload } = useLoad(() => client.retentionSettings());
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const save = async (patch: { days?: number; confirmed?: boolean }, done?: string) => {
    try {
      setData(await client.saveRetention(patch));
      if (patch.days !== undefined) setDraft(null);
      if (done) toast(done);
    } catch (e: unknown) { toast(describeError(e), 'error'); }
  };
  const saveDays = () => {
    const parsed = parseRetentionDays(draft ?? '');
    setProblem(parsed.ok ? null : parsed.error);
    if (parsed.ok) void save({ days: parsed.value }, `Articles are kept for ${plural(parsed.value, 'day')}.`);
  };
  const run = async (fn: () => Promise<string>) => {
    try {
      toast(await fn());
      await reload();
      onChanged();
    } catch (e: unknown) { toast(describeError(e), 'error'); }
  };

  return (
    <>
      <Panel title="Old articles" loading={!data} error={error} onRetry={() => void reload()}
             sub={data && `${data.preview.articles} of ${plural(data.preview.total, 'article')} are older than ${plural(data.days, 'day')}. The ${data.preview.saved} saved ones are never deleted.`}>
        {data && (
          <>
            <Field label="Keep articles for, in days" keyboardType="number-pad" maxLength={5} value={draft ?? String(data.days)} onChangeText={setDraft} error={problem} style={styles.space} />
            {draft !== null && <Button variant="primary" onPress={saveDays} style={styles.space}>Save days</Button>}
            <SwitchRow label="Delete old articles" hint="Permanently. They can't come back." value={data.confirmed} onChange={(confirmed) => void save({ confirmed })} first />
            <Row label="Delete them now">
              <Button disabled={!data.confirmed} onPress={() => confirm(
                `Delete ${plural(data.preview.articles, 'article')}?`, `They are older than ${plural(data.days, 'day')}. This can't be undone.`, 'Delete articles',
                () => void run(async () => `Deleted ${plural((await client.pruneNow()).removed, 'article')}.`),
              )}>Delete now</Button>
            </Row>
          </>
        )}
      </Panel>
      <Panel title="Read articles">
        <Row first label="Clear read articles" hint="For everyone who uses this server">
          <Button onPress={() => confirm(
            'Clear read articles for everyone?', "Every person's read articles leave their list.", 'Clear read',
            () => void run(async () => `Cleared ${plural((await client.clearRead()).cleared, 'article')}.`),
          )}>Clear read</Button>
        </Row>
      </Panel>
    </>
  );
}

const styles = StyleSheet.create({ space: { marginTop: 12 } });
