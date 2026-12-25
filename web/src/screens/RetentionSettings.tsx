import { useState } from 'react';
import { api } from '../api/client';
import { Panel, Row, Switch } from '../components/Panel';
import { useToast } from '../components/Toast';
import { ConfirmDialog } from '../daylight/ui';
import { useLoad } from '../useLoad';

const n = (count: number) => `${count} ${count === 1 ? 'article' : 'articles'}`;

/** How long articles are kept. Off until someone confirms: the first run would delete nearly everything. */
export function RetentionSettings({ onChanged }: { onChanged: () => void }) {
  const toast = useToast();
  const { data, setData, failed, reload } = useLoad(() => api.retentionSettings());
  const [days, setDays] = useState<string | null>(null);
  const [asking, setAsking] = useState<'prune' | 'clear' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (patch: { days?: number; confirmed?: boolean }) => {
    try { setData(await api.saveRetention(patch)); setDays(null); } catch (e) { toast((e as Error).message, { tone: 'error' }); }
  };
  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    try {
      toast(await fn());
      setAsking(null);
      await reload();
      onChanged();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="dl-cols">
      <Panel title="Old articles" loading={!data} failed={failed} onRetry={() => void reload()}
             sub={data && `${data.preview.articles} of ${data.preview.total} articles are older than ${data.days} days. The ${data.preview.saved} saved ones are never deleted.`}>
        {data && (
          <>
            <div className="dl-setting">
              <span>Keep articles for<small>Days</small></span>
              <input className="dl-input is-num" type="number" min="0" aria-label="Days to keep articles" value={days ?? data.days} onChange={(e) => setDays(e.target.value)} />
              {days !== null && <button type="button" className="dl-btn is-primary" disabled={days === ''} onClick={() => void save({ days: Number(days) })}>Save</button>}
            </div>
            <Row label="Delete old articles" hint="Permanently. They can't come back.">
              <Switch label="Delete old articles" checked={data.confirmed} onChange={(confirmed) => void save({ confirmed })} />
            </Row>
            <Row as="div" label="Delete them now">
              <button type="button" className="dl-btn" disabled={!data.confirmed} onClick={() => { setError(null); setAsking('prune'); }}>Delete now</button>
            </Row>
          </>
        )}
      </Panel>
      <Panel title="Read articles">
        <Row as="div" label="Clear read articles" hint="For everyone who uses this server">
          <button type="button" className="dl-btn" onClick={() => { setError(null); setAsking('clear'); }}>Clear read</button>
        </Row>
      </Panel>
      {asking === 'prune' && data && (
        <ConfirmDialog title={`Delete ${n(data.preview.articles)}?`} confirm="Delete articles" busy={busy} error={error} onClose={() => setAsking(null)}
                       onConfirm={() => void run(async () => `Deleted ${n((await api.pruneNow()).removed)}.`)}>
          They are older than {data.days} days. This can't be undone.
        </ConfirmDialog>
      )}
      {asking === 'clear' && (
        <ConfirmDialog title="Clear read articles for everyone?" confirm="Clear read" busy={busy} error={error} onClose={() => setAsking(null)}
                       onConfirm={() => void run(async () => `Cleared ${n((await api.clearRead()).cleared)}.`)}>
          Every person's read articles leave their list.
        </ConfirmDialog>
      )}
    </div>
  );
}
