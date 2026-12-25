import { useState } from 'react';
import type { HistogramBucket } from '@shared/api';
import { api } from '../api/client';
import { Panel } from '../components/Panel';
import { useToast } from '../components/Toast';
import { PageHead } from '../daylight/Shell';
import { ErrorText, Loading, Note, Seg } from '../daylight/ui';
import { useLoad } from '../useLoad';

/** Is the ranking any good? Measured against your votes. */
export function Insights() {
  const toast = useToast();
  const { data, failed, reload } = useLoad(() => api.insights());
  // The field's own text: a number that reformats itself would fight someone typing "0.4".
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const value = draft ?? data?.threshold.toFixed(2) ?? '';
  const apply = async (next: number) => {
    setError(null);
    try {
      const { threshold } = await api.applyThreshold(next);
      setDraft(null);
      toast(`Set the limit to ${threshold}.`);
      await reload();
    } catch (e) { setError((e as Error).message); }
  };
  const head = <PageHead title="Your stats" sub="How well the scores match what you like" />;
  if (failed && !data) return <>{head}<Note tone="err" action={<button type="button" className="dl-btn" onClick={() => void reload()}>Try again</button>}>Could not load your stats.</Note></>;
  if (!data) return <>{head}<div className="dl-card"><Loading rows={4} height={60} /></div></>;

  const { agreement: a, suggestion, pipeline: p } = data;
  // The state someone really got stuck in: the number alone does not say the list is about to empty.
  const hidesAll = data.histogram.length > 0 && data.histogram.every((b) => b.hi <= data.threshold || b.n === 0);
  const canUndo = data.threshold_previous !== null && data.threshold_previous !== data.threshold;

  return (
    <>
      {head}
      {/* A run that scored 0 articles in no time failed. Only here is the reason shown. */}
      {data.llm_error && <Note tone="err"><b>The last run failed.</b>{data.llm_error}</Note>}
      <div className="dl-cols">
        <div className="dl-stack">
          <Scores buckets={data.histogram} threshold={data.threshold} />
          <Panel title="Your votes">
            {a.rate === null ? <p className="dl-muted">You have not voted yet, so there is nothing to compare.</p> : (
              <div className="agreement">
                <b className="big">{a.rate}%</b>
                <p>
                  of your {a.votes} votes agree with the score. {a.likes_ok} of {a.likes} likes are above the limit, and{' '}
                  {a.dislikes_ok} of {a.dislikes} dislikes below it.
                </p>
              </div>
            )}
          </Panel>
          <Panel title="Score limit" sub="Articles under it are hidden.">
            {suggestion && suggestion.threshold !== data.threshold && (
              <Note action={<button type="button" className="dl-btn is-primary" onClick={() => void apply(suggestion.threshold)}>Use it</button>}>
                <b>Suggested: {suggestion.threshold.toFixed(2)}</b>It would agree with {suggestion.rate}% of your votes.
              </Note>
            )}
            <div className="dl-setting">
              <span>Limit<small>From 0 to 1</small></span>
              <input className="dl-input is-num" aria-label="Score limit" type="number" min="0" max="1" step="0.05" value={value} onChange={(e) => setDraft(e.target.value)} />
              <button type="button" className="dl-btn" disabled={!Number.isFinite(parseFloat(value))} onClick={() => void apply(parseFloat(value))}>Set limit</button>
            </div>
            {/* Always a way back: a limit that hides everything must not be a one-way door. */}
            <div className="inline">
              {canUndo && <button type="button" className="dl-btn" onClick={() => void apply(data.threshold_previous!)}>Undo, back to {data.threshold_previous!.toFixed(2)}</button>}
              <button type="button" className="dl-btn" disabled={data.threshold === data.threshold_default} onClick={() => void apply(data.threshold_default)}>
                Use the default, {data.threshold_default.toFixed(2)}
              </button>
            </div>
            {error && <ErrorText>{error}</ErrorText>}
            {hidesAll && <Note tone="warn">Every scored article is below this limit, so your list will be empty. Set a lower one.</Note>}
          </Panel>
        </div>
        <div className="dl-stack">
          <Votes title="By feed" sub="A feed you never like is a feed to drop." what="Feed"
                 rows={data.per_feed.map((f) => ({ name: f.feed, likes: f.likes, dislikes: f.dislikes, articles: f.articles }))} />
          <Votes title="By topic" what="Topic" rows={data.per_topic.map((t) => ({ name: t.topic, likes: t.likes, dislikes: t.dislikes }))} />
          <Panel title="Articles">
            <dl className="facts">
              {([['Ready', p.ready], ['Waiting for a score', p.unscored], ['Waiting for a summary', p.unsummarized], ['Hidden', p.hidden], ['In total', p.total]] as const)
                .map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
            </dl>
          </Panel>
          <Panel title="Recent runs">
            {data.runs.length === 0 && <p className="dl-muted">No runs yet.</p>}
            {data.runs.map((r, i) => (
              <div className="run" key={r.started_at ?? i}>
                <span>{(r.finished_at ?? r.started_at ?? '').slice(0, 16).replace('T', ' ')}</span>
                <span>
                  {r.skipped ? 'Skipped, another run was busy' : `${r.scored_n} scored, ${r.summarized_n} summarized`}
                  {r.errors_n > 0 && `, ${r.errors_n} ${r.errors_n === 1 ? 'error' : 'errors'}`}
                </span>
                <span className="dl-muted">{r.seconds === null ? '' : `${r.seconds.toFixed(1)} s`}</span>
              </div>
            ))}
          </Panel>
        </div>
      </div>
    </>
  );
}

const range = (b: HistogramBucket) => `${b.lo.toFixed(2)} to ${b.hi.toFixed(2)}`;

/** Where every scored article landed. The bars left of the line are hidden. */
function Scores({ buckets, threshold }: { buckets: HistogramBucket[]; threshold: number }) {
  const [as, setAs] = useState<'chart' | 'table'>('chart');
  // Scaled to the tallest bar: these are counts, with no natural top.
  const peak = Math.max(1, ...buckets.map((b) => b.n));
  return (
    <section className="dl-card setcard" aria-label="Scores">
      <div className="charthead">
        <h2>Scores</h2>
        <Seg label="Show scores as" value={as} options={[{ value: 'chart', label: 'Chart' }, { value: 'table', label: 'Table' }]} onChange={setAs} />
      </div>
      <p className="dl-muted">Every scored article. Those left of the line, under {threshold.toFixed(2)}, are hidden.</p>
      {as === 'chart' ? (
        <div className="histogram" role="img" aria-label={`Articles by score. The fullest group has ${peak}.`}>
          <span className="top">{peak}</span>
          <div className="bars">
            {buckets.map((b) => (
              <i key={b.lo} title={`${range(b)}: ${b.n} articles`} className={b.hi <= threshold ? 'is-hidden' : undefined} style={{ height: `${(b.n / peak) * 100}%` }} />
            ))}
            <em style={{ left: `${threshold * 100}%` }} />
          </div>
          <div className="axis"><span>0</span><span>0.5</span><span>1</span></div>
        </div>
      ) : (
        <div className="scrollbox">
          <table className="dl-table">
            <thead><tr><th>Score</th><th className="num">Articles</th></tr></thead>
            <tbody>{buckets.map((b) => <tr key={b.lo}><td>{range(b)}</td><td className="num">{b.n}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Likes against dislikes. The numbers are in the rows, so the chart is its own table. */
function Votes({ title, sub, what, rows }: {
  title: string; sub?: string; what: string; rows: { name: string; likes: number; dislikes: number; articles?: number }[];
}) {
  const peak = Math.max(1, ...rows.map((r) => r.likes + r.dislikes));
  const withArticles = rows.some((r) => r.articles !== undefined);
  return (
    <Panel title={title} sub={sub}>
      {rows.length === 0 ? <p className="dl-muted">No votes yet.</p> : (
        <div className="scrollbox">
          <table className="dl-table votetable">
            <thead>
              <tr>
                <th>{what}</th>
                {withArticles && <th className="num wide-only">Articles</th>}
                <th className="num"><i className="key is-like" />Likes</th>
                <th className="num"><i className="key is-dislike" />Dislikes</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name}>
                  <td>{r.name}
                    <span className="votebar" aria-hidden="true">
                      <i className="is-like" style={{ width: `${(r.likes / peak) * 100}%` }} />
                      <i className="is-dislike" style={{ width: `${(r.dislikes / peak) * 100}%` }} />
                    </span>
                  </td>
                  {withArticles && <td className="num wide-only">{r.articles}</td>}
                  <td className="num">{r.likes}</td>
                  <td className="num">{r.dislikes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
