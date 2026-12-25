import { useCallback, useEffect, useState } from 'react';
import type { OllamaLog } from '@shared/api';
import { api } from '../api/client';
import { Row, Switch } from '../components/Panel';
import { useToast } from '../components/Toast';
import { PageHead } from '../daylight/Shell';
import { ConfirmDialog, Empty, Icon, Loading, Note } from '../daylight/ui';

/**
 * What was sent to the model and what came back. Off by default and kept short, or a busy server
 * would fill the disk with prompts.
 */
export function CallLog({ onBack }: { onBack: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<OllamaLog | null>(null);
  const [failed, setFailed] = useState(false);
  const [failedOnly, setFailedOnly] = useState(false);
  const [asking, setAsking] = useState(false);
  const load = useCallback(() => api.ollamaLog(failedOnly).then((d) => { setData(d); setFailed(false); }, () => setFailed(true)), [failedOnly]);
  useEffect(() => { void load(); }, [load]);
  const run = async (fn: () => Promise<unknown>, done?: string) => {
    try { await fn(); if (done) toast(done); await load(); } catch (e) { toast((e as Error).message, { tone: 'error' }); }
  };
  // An empty log means no calls are made, or none are needed. The queue tells them apart.
  const queue = data ? Object.entries(data.queue).map(([k, v]) => `${v} ${k}`).join(', ') : '';

  return (
    <>
      <PageHead title="Model log" sub={data && `${data.summary.total} calls, ${data.summary.failed} failed`} back={{ label: 'Back to Server settings', onClick: onBack }}>
        <button type="button" className="dl-btn on-ground" disabled={!data?.calls.length} onClick={() => setAsking(true)}><Icon name="trash" />Clear log</button>
      </PageHead>
      {failed && <Note tone="err" action={<button type="button" className="dl-btn" onClick={() => void load()}>Try again</button>}>Could not load the log.</Note>}
      {!data ? !failed && <div className="dl-card"><Loading rows={3} height={48} /></div> : (
        <>
          <div className="dl-card setcard">
            <Row label="Record calls" hint={`Keeps the last ${data.keep}`}><Switch label="Record calls" checked={data.enabled} onChange={(on) => void run(() => api.setOllamaLog(on))} /></Row>
            <Row label="Only failed calls"><Switch label="Only failed calls" checked={failedOnly} onChange={setFailedOnly} /></Row>
            <p className="dl-muted queue">Queue: {queue || 'empty'}.{data.last_run && ` Last run ${data.last_run.slice(0, 16).replace('T', ' ')}.`}</p>
          </div>
          {data.calls.length === 0 ? (
            <div className="dl-card"><Empty icon="logs" title={data.enabled ? 'No calls yet' : 'Recording is off'}>{data.enabled ? 'They show up here as they happen.' : 'Turn it on to see the next calls.'}</Empty></div>
          ) : (
            <div className="dl-card folds calls">
              {data.calls.map((c) => (
                <details key={c.id}>
                  <summary>
                    <Icon name={c.ok ? 'check' : 'warn'} size={20} className={c.ok ? 'is-ok' : 'is-error'} />
                    <span className="grow"><b>{c.action}</b><small>{(c.at ?? '').slice(11, 19)}, {c.model}</small></span>
                    <small>{c.ok ? `${c.duration_ms} ms` : `Failed: ${c.error ?? `HTTP ${c.status_code}`}`}</small>
                  </summary>
                  <h3>Sent</h3><pre>{c.request_preview}</pre>
                  <h3>Received</h3><pre>{c.response_preview || 'Nothing'}</pre>
                </details>
              ))}
            </div>
          )}
        </>
      )}
      {asking && (
        <ConfirmDialog title="Clear the whole log?" confirm="Clear log" onClose={() => setAsking(false)}
                       onConfirm={() => { setAsking(false); void run(() => api.clearOllamaLog(), 'Cleared the log.'); }}>This can't be undone.</ConfirmDialog>
      )}
    </>
  );
}
