import { useState } from 'react';
import type { ModelAction, PromptSlot, ReaderSettings, TopicRule } from '@shared/api';
import type { ModelSettingsWithReason } from '@shared/api';
import { api } from '../api/client';
import { Panel, Row, Switch } from '../components/Panel';
import { useToast } from '../components/Toast';
import { ErrorText, Note, Seg } from '../daylight/ui';
import { useLoad } from '../useLoad';

const words = (e: unknown) => (e as Error).message;

/** Everything about the server, for admins. Every endpoint behind it checks again. */
export function ServerSettings({ onLog, onChanged }: { onLog: () => void; onChanged: () => void }) {
  return (
    <div className="dl-cols">
      <div className="dl-stack">
        <ModelServer />
        <Models />
        <Prompts />
      </div>
      <div className="dl-stack">
        <Reading onChanged={onChanged} />
        <TopicRules onChanged={onChanged} />
        <Panel title="Model log">
          <Row as="div" label="Calls to the model" hint="What was sent and what came back"><button type="button" className="dl-btn" onClick={onLog}>Open log</button></Row>
        </Panel>
      </div>
    </div>
  );
}

function ModelServer() {
  const toast = useToast();
  const { data, setData, failed, reload } = useLoad(() => api.ollamaSettings());
  const [draft, setDraft] = useState<{ host: string; port: string } | null>(null);
  const [probe, setProbe] = useState<{ ok: boolean; message: string } | 'testing' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const host = draft?.host ?? data?.host ?? '';
  const port = draft?.port ?? data?.port ?? '';

  return (
    <Panel title="Model server" loading={!data} failed={failed} onRetry={() => void reload()}>
      {data && (
        <>
          <div className="dl-setting">
            <span className="full">Address
              <small>{data.using_env ? `Blank, so the server's own setting is used: ${data.env_base}` : `In use: ${data.active_base}`}</small>
            </span>
            <input className="dl-input host" aria-label="Host" value={host} onChange={(e) => setDraft({ host: e.target.value, port })} />
            <input className="dl-input is-num" aria-label="Port" inputMode="numeric" value={port} onChange={(e) => setDraft({ host, port: e.target.value })} />
            {/* Tests what is in the boxes, not what is stored: saving first is how a working setup gets replaced by a broken one. */}
            <button type="button" className="dl-btn" disabled={probe === 'testing'} onClick={async () => {
              setProbe('testing');
              try { setProbe(await api.testOllama(host, port)); } catch (e) { setProbe({ ok: false, message: words(e) }); }
            }}>{probe === 'testing' ? 'Testing…' : 'Test'}</button>
            {draft && (
              <button type="button" className="dl-btn is-primary" onClick={async () => {
                setError(null);
                try { setData(await api.saveOllama(host, port)); setDraft(null); toast('Saved the address.'); } catch (e) { setError(words(e)); }
              }}>Save</button>
            )}
          </div>
          {error && <ErrorText>{error}</ErrorText>}
          {probe && probe !== 'testing' && <Note tone={probe.ok ? 'ok' : 'err'} role="status">{probe.message}</Note>}
        </>
      )}
    </Panel>
  );
}

function Models() {
  const toast = useToast();
  const { data, setData, failed, reload } = useLoad<ModelSettingsWithReason>(() => api.modelSettings());
  const unreachable = data?.installed.length === 0;
  // Busy is not broken: it asks for patience, and must not read like something to fix.
  const problem = data?.installed_error || '';
  const busy = /\bis busy \(HTTP (503|429)\)/.test(problem);
  const pick = async (id: string, model: string) => {
    try { setData(await api.saveModels({ [id]: model })); toast('Saved the model.'); } catch (e) { toast(words(e), { tone: 'error' }); }
  };

  return (
    <Panel title="Models" sub="Each job can use its own model." loading={!data} failed={failed} onRetry={() => void reload()}>
      {data && (
        <>
          {unreachable && (
            <Note tone={busy ? 'warn' : 'err'}>
              {problem || 'Could not reach the model server, so the installed models are unknown.'}{' '}
              {busy
                ? 'Nothing changed: your choices stay as they are until it answers again.'
                : 'Check the address above. A model that is chosen here but not installed there fails on every call.'}
            </Note>
          )}
          {data.actions.map((a) => <ModelJob key={a.id} job={a} installed={data.installed} onPick={(m) => void pick(a.id, m)} />)}
          <details className="more">
            <summary>How to choose a model</summary>
            <p>
              Two things matter: whether the job needs JSON, and whether it runs on every article or only now and then.
              <b> Reasoning models</b> (gpt-oss, deepseek-r1 and similar) think before they answer. That breaks the JSON
              jobs and is slow on every article, but it is the best choice for the rare jobs that write text.
            </p>
          </details>
          <button type="button" className="dl-btn" disabled={unreachable} onClick={async () => {
            try { await api.useRecommendedModels(); await reload(); toast('Applied every suggestion.'); } catch (e) { toast(words(e), { tone: 'error' }); }
          }}>Apply every suggestion</button>
        </>
      )}
    </Panel>
  );
}

function ModelJob({ job: a, installed, onPick }: { job: ModelAction; installed: string[]; onPick: (model: string) => void }) {
  const missing = a.installed === false;
  const suggestion = a.recommended && a.recommended !== a.current ? a.recommended : null;
  return (
    <div className="modeljob">
      <label className="dl-setting">
        <span>
          {a.label}
          <small>{a.description} {a.guidance}</small>
          {(a.json_output || a.heavy) && (
            <span className="chips">
              {a.json_output && <span className="dl-tag">JSON</span>}
              {a.heavy && <span className="dl-tag">Every article</span>}
            </span>
          )}
        </span>
        <select className="dl-select" value={a.explicit} onChange={(e) => onPick(e.target.value)}>
          {/* Blank is a real choice: it clears the setting and lets the job fall back. */}
          <option value="">Default{a.inherited ? ` (${a.current})` : ''}</option>
          {installed.map((m) => <option key={m} value={m}>{m}{m === a.recommended ? ', suggested' : ''}</option>)}
          {/* Kept in the list, or the panel would show a model the server is not using. */}
          {a.explicit && !installed.includes(a.explicit) && <option value={a.explicit}>{a.explicit}, not installed</option>}
        </select>
      </label>
      {(missing || a.suboptimal || suggestion) && (
        <Note tone={missing ? 'err' : a.suboptimal ? 'warn' : undefined}
              action={suggestion && <button type="button" className={missing ? 'dl-btn is-primary' : 'dl-btn'} onClick={() => onPick(suggestion)}>Use it</button>}>
          {missing && <b>{a.current} is not installed, so this job fails every time.</b>}
          {!missing && a.suboptimal && <b>{a.current} thinks before it answers, which does not suit this job.</b>}
          {suggestion && <>Suggested: {suggestion}. {a.why}</>}
        </Note>
      )}
    </div>
  );
}

const PADDING: Record<string, string> = { off: 'Leave as is', highlight: 'Highlight', remove: 'Fold away' };

function Reading({ onChanged }: { onChanged: () => void }) {
  const toast = useToast();
  const { data, setData, failed, reload } = useLoad(() => api.readerSettings());
  const save = async (patch: Partial<ReaderSettings>) => {
    try { setData(await api.saveReaderSettings(patch)); onChanged(); } catch (e) { toast(words(e), { tone: 'error' }); }
  };
  return (
    <Panel title="Reading" loading={!data} failed={failed} onRetry={() => void reload()}>
      {data && (
        <>
          <Row label="Rewrite clickbait headlines"><Switch label="Rewrite clickbait headlines" checked={data.declickbait} onChange={(declickbait) => void save({ declickbait })} /></Row>
          <Row label="Article padding" hint="Related links, promos and older news">
            <select className="dl-select" value={data.content_filter_mode} onChange={(e) => void save({ content_filter_mode: e.target.value })}>
              {data.content_filter_modes.map((m) => <option key={m} value={m}>{PADDING[m] ?? m}</option>)}
            </select>
          </Row>
          <Row label="Use the model to find padding" hint="As well as the pattern search"><Switch label="Use the model to find padding" checked={data.content_filter_llm} onChange={(on) => void save({ content_filter_llm: on })} /></Row>
          <Row label="Notify about high-scoring articles"><Switch label="Notify about high-scoring articles" checked={data.notify_high_score} onChange={(on) => void save({ notify_high_score: on })} /></Row>
        </>
      )}
    </Panel>
  );
}

function TopicRules({ onChanged }: { onChanged: () => void }) {
  const toast = useToast();
  const { data, setData, failed, reload } = useLoad(() => api.topicRules());
  const set = async (t: TopicRule, rule: 'mute' | 'boost' | 'clear') => {
    try { setData(await api.setTopicRule(rule, t.topic, rule === 'boost' ? 0.1 : undefined)); onChanged(); } catch (e) { toast(words(e), { tone: 'error' }); }
  };
  return (
    <Panel title="Topic rules" sub="These apply to everyone. Your own are in Profile." loading={!data} failed={failed} onRetry={() => void reload()}>
      {data && (
        <>
          <div className="scrollbox">
            {data.topics.slice(0, 30).map((t) => (
              <Row as="div" key={t.topic} label={t.topic} hint={`${t.articles} ${t.articles === 1 ? 'article' : 'articles'}`}>
                <Seg label={`Rule for ${t.topic}`} value={t.muted ? 'mute' : t.adjustment > 0 ? 'boost' : 'clear'}
                     options={[{ value: 'mute', label: 'Mute' }, { value: 'clear', label: 'None' }, { value: 'boost', label: 'Boost' }]}
                     onChange={(rule) => void set(t, rule)} />
              </Row>
            ))}
            {data.topics.length === 0 && <p className="dl-muted">No topics yet. They come with the first articles.</p>}
          </div>
          <button type="button" className="dl-btn" onClick={async () => {
            try {
              const { renormalized } = await api.tidyTopics();
              toast(`Tidied the topics of ${renormalized} articles.`);
              await reload();
            } catch (e) { toast(words(e), { tone: 'error' }); }
          }}>Tidy topics</button>
        </>
      )}
    </Panel>
  );
}

/**
 * What the model is told, and the parts you may change. Not the whole prompt: dropping a
 * placeholder does not fail, it scores an article the model never saw.
 */
function Prompts() {
  const { data, setData, failed, reload } = useLoad(() => api.promptSettings());
  return (
    <Panel title="Prompts" sub="Sent to the model with every article. These parts are yours to change." loading={!data} failed={failed} onRetry={() => void reload()}>
      {data && (
        <>
          <div className="folds">
            {data.slots.map((slot) => <Slot key={`${slot.id}:${slot.value}`} slot={slot} onSave={async (v) => setData(await api.savePrompt(slot.id, v))} />)}
          </div>
          <h3>What is sent</h3>
          <p className="dl-muted">The whole text, with a real article. The model log cuts it short.</p>
          <div className="folds">
            {data.rendered.map((r) => (
              <details key={r.id}>
                <summary>{r.label} <small>{r.text.length} characters</small></summary>
                <pre>{r.text}</pre>
              </details>
            ))}
          </div>
          <details className="more">
            <summary>What always stays</summary>
            <ul>{data.locked.map((w) => <li key={w}>{w}</li>)}</ul>
          </details>
        </>
      )}
    </Panel>
  );
}

function Slot({ slot, onSave }: { slot: PromptSlot; onSave: (value: string) => Promise<void> }) {
  const toast = useToast();
  const [draft, setDraft] = useState(slot.value);
  const [error, setError] = useState<string | null>(null);
  const save = async (value: string, done: string) => {
    setError(null);
    try { await onSave(value); toast(done); } catch (e) { setError(words(e)); }
  };
  return (
    <details>
      <summary>{slot.label} {!slot.is_default && <span className="dl-tag">Changed</span>}</summary>
      <p className="dl-muted">{slot.help}</p>
      <textarea className="dl-input" aria-label={slot.label} value={draft} rows={Math.min(14, Math.max(2, draft.split('\n').length + 1))} onChange={(e) => setDraft(e.target.value)} />
      {error && <ErrorText>{error}</ErrorText>}
      <div className="dl-actions">
        {/* Empty goes back to the built-in text, so there is no way to end up with none. */}
        <button type="button" className="dl-btn" disabled={slot.is_default} onClick={() => void save('', 'Went back to the original text.')}>Use the original</button>
        <button type="button" className="dl-btn is-primary" onClick={() => void save(draft, 'Saved the prompt.')}>Save prompt</button>
      </div>
    </details>
  );
}
