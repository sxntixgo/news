import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { ModelAction, ModelSettingsWithReason, PromptSlot, ReaderSettings, TopicRule } from '@shared/api';

import { plural } from '../../article';
import { Button, confirm, Field, Fold, LinkRow, Mono, Note, Panel, Row, Segments, showMenu, SwitchRow, useDs, useToast } from '../../ds';
import { describeError } from '../../errors';
import { useLoad } from '../../hooks/useLoad';
import { useSession } from '../../session';
import { configuredModelMissing, notInstalledOption, parsePort, serverBusy } from '../../settings';

/** How much a boosted topic adds to a score. The server takes it with each request. */
const TOPIC_BOOST = 0.1;

/** The models and what they do, for admins. Every endpoint behind it checks again. */
export function LlmServer({ onLog, onChanged }: { onLog: () => void; onChanged: () => void }) {
  return (
    <>
      <ModelServer />
      <Models />
      <Reading onChanged={onChanged} />
      <TopicRules onChanged={onChanged} />
      <Prompts />
      <Panel title="Model log"><LinkRow first label="Calls to the model" hint="What was sent and what came back" onPress={onLog} /></Panel>
    </>
  );
}

function ModelServer() {
  const { client } = useSession();
  const toast = useToast();
  const { data, setData, error, reload } = useLoad(() => client.ollamaSettings());
  const [draft, setDraft] = useState<{ host: string; port: string } | null>(null);
  const [probe, setProbe] = useState<{ ok: boolean; message: string } | 'testing' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const host = (draft?.host ?? data?.host ?? '').trim();
  const port = (draft?.port ?? data?.port ?? '').trim();

  const save = async () => {
    const parsed = parsePort(port);
    setProblem(parsed.ok ? null : parsed.error);
    if (!parsed.ok) return;
    try {
      setData(await client.saveOllama(host, port));
      setDraft(null);
      toast('Saved the address.');
    } catch (e: unknown) { setProblem(describeError(e)); }
  };
  // Tests what is in the boxes, not what is stored: saving first is how a working setup gets replaced by a broken one.
  const test = async () => {
    setProbe('testing');
    try { setProbe(await client.testOllama(host, port)); } catch (e: unknown) { setProbe({ ok: false, message: describeError(e) }); }
  };

  return (
    <Panel title="Model server" loading={!data} error={error} onRetry={() => void reload()}
           sub={data && (data.using_env ? `Blank, so the server's own setting is used: ${data.env_base}` : `In use: ${data.active_base}`)}>
      <Field label="Host" autoCapitalize="none" autoCorrect={false} value={draft?.host ?? data?.host} onChangeText={(v) => setDraft({ host: v, port })} style={styles.space} />
      <Field label="Port" keyboardType="number-pad" maxLength={5} value={draft?.port ?? data?.port} onChangeText={(v) => setDraft({ host, port: v })} error={problem} style={styles.space} />
      {probe && probe !== 'testing' && <Note tone={probe.ok ? 'ok' : 'error'}>{probe.message}</Note>}
      <View style={styles.buttons}>
        <Button variant="primary" disabled={!draft} onPress={() => void save()}>Save address</Button>
        <Button disabled={probe === 'testing'} onPress={() => void test()}>{probe === 'testing' ? 'Testing…' : 'Test connection'}</Button>
      </View>
    </Panel>
  );
}

function Models() {
  const { colors, type } = useDs();
  const { client } = useSession();
  const toast = useToast();
  const { data, setData, error, reload } = useLoad<ModelSettingsWithReason>(() => client.modelSettings());
  const unreachable = data?.installed.length === 0;
  // Busy is not broken: it asks for patience, and must not read like something to fix.
  const problem = data?.installed_error || '';
  const busy = serverBusy(problem);
  const pick = async (id: string, model: string) => {
    try { setData(await client.saveModels({ [id]: model })); toast('Saved the model.'); } catch (e: unknown) { toast(describeError(e), 'error'); }
  };
  const applyAll = async () => {
    try { await client.useRecommendedModels(); await reload(); toast('Applied every suggestion.'); } catch (e: unknown) { toast(describeError(e), 'error'); }
  };
  return (
    <Panel title="Models" sub="Each job can use its own model." loading={!data} error={error} onRetry={() => void reload()}>
      {unreachable && (
        <Note tone={busy ? 'warn' : 'error'}>
          {`${problem || 'Could not reach the model server, so the installed models are unknown.'} ${busy
            ? 'Nothing changed: your choices stay as they are until it answers again.'
            : 'Check the address above. A model that is chosen here but not installed there fails on every call.'}`}
        </Note>
      )}
      {data?.actions.map((a, i) => <ModelJob key={a.id} job={a} installed={data.installed} first={i === 0} onPick={(m) => void pick(a.id, m)} />)}
      <Fold title="How to choose a model">
        <Text style={[type.phoneSmall, { color: colors.textMuted }]}>
          Two things matter: whether the job needs JSON, and whether it runs on every article or only now and then. Reasoning models (gpt-oss, deepseek-r1 and similar) think before they answer. That breaks the JSON jobs and is slow on every article, but it is the best choice for the rare jobs that write text.
        </Text>
      </Fold>
      <Button disabled={unreachable} onPress={() => void applyAll()} style={styles.space}>Apply every suggestion</Button>
    </Panel>
  );
}

function ModelJob({ job: a, installed, first, onPick }: { job: ModelAction; installed: string[]; first: boolean; onPick: (model: string) => void }) {
  const missing = configuredModelMissing(a);
  const suggestion = a.recommended && a.recommended !== a.current ? a.recommended : null;
  const byDefault = a.inherited ? `Default (${a.current})` : 'Default';
  const facts = [a.json_output && 'Needs JSON', a.heavy && 'runs on every article'].filter(Boolean).join(', ');
  const choose = () => showMenu(a.label, [
    // Blank is a real choice: it clears the setting and lets the job fall back.
    { text: byDefault, onPress: () => onPick('') },
    ...installed.map((m) => ({ text: m === a.recommended ? `${m}, suggested` : m, onPress: () => onPick(m) })),
    // Kept in the list, or the panel would show a model the server is not using.
    ...(notInstalledOption(a.explicit, installed) ? [{ text: `${a.explicit}, not installed`, onPress: () => onPick(a.explicit) }] : []),
  ]);
  return (
    <View>
      <LinkRow under first={first} label={a.label} hint={[a.description, a.guidance, facts && `${facts[0]!.toUpperCase()}${facts.slice(1)}.`].filter(Boolean).join(' ')} value={a.explicit || byDefault} onPress={choose} />
      {(missing || a.suboptimal || suggestion) && (
        <Note tone={missing ? 'error' : a.suboptimal ? 'warn' : 'info'}
              title={missing ? `${a.current} is not installed, so this job fails every time.` : a.suboptimal ? `${a.current} thinks before it answers, which does not suit this job.` : undefined}
              action={suggestion && <Button onPress={() => onPick(suggestion)} label={`Use ${suggestion} for ${a.label}`}>Use it</Button>}>
          {suggestion && `Suggested: ${suggestion}. ${a.why}`}
        </Note>
      )}
    </View>
  );
}

const PADDING: Record<string, string> = { off: 'Leave as is', highlight: 'Highlight', remove: 'Fold away' };

function Reading({ onChanged }: { onChanged: () => void }) {
  const { client } = useSession();
  const toast = useToast();
  const { data, setData, error, reload } = useLoad(() => client.readerSettings());
  const save = async (patch: Partial<ReaderSettings>) => {
    try { setData(await client.saveReaderSettings(patch)); onChanged(); } catch (e: unknown) { toast(describeError(e), 'error'); }
  };
  const choose = () => showMenu('Article padding', (data?.content_filter_modes ?? []).map((m) => ({ text: PADDING[m] ?? m, onPress: () => void save({ content_filter_mode: m }) })));
  return (
    <Panel title="Reading" loading={!data} error={error} onRetry={() => void reload()}>
      {data && (
        <>
          <SwitchRow first label="Rewrite clickbait headlines" value={data.declickbait} onChange={(declickbait) => void save({ declickbait })} />
          <LinkRow label="Article padding" hint="Related links, promos and older news" value={PADDING[data.content_filter_mode] ?? data.content_filter_mode} onPress={choose} />
          <SwitchRow label="Use the model to find padding" hint="As well as the pattern search" value={data.content_filter_llm} onChange={(on) => void save({ content_filter_llm: on })} />
          <SwitchRow label="Notify about high-scoring articles" value={data.notify_high_score} onChange={(on) => void save({ notify_high_score: on })} />
        </>
      )}
    </Panel>
  );
}

function TopicRules({ onChanged }: { onChanged: () => void }) {
  const { colors, type } = useDs();
  const { client } = useSession();
  const toast = useToast();
  const { data, setData, error, reload } = useLoad(() => client.topicRules());
  const set = async (t: TopicRule, rule: 'mute' | 'boost' | 'clear') => {
    try { setData(await client.setTopicRule(rule, t.topic, rule === 'boost' ? TOPIC_BOOST : undefined)); onChanged(); } catch (e: unknown) { toast(describeError(e), 'error'); }
  };
  const tidy = async () => {
    try {
      const { renormalized } = await client.tidyTopics();
      toast(`Tidied the topics of ${plural(renormalized, 'article')}.`);
      await reload();
    } catch (e: unknown) { toast(describeError(e), 'error'); }
  };
  return (
    <Panel title="Topic rules" sub="These apply to everyone. Your own are in Profile." loading={!data} error={error} onRetry={() => void reload()}>
      {data?.topics.slice(0, 30).map((t, i) => (
        <Row key={t.topic} first={i === 0} label={t.topic} hint={plural(t.articles, 'article')}>
          <Segments label={`Rule for ${t.topic}`} value={t.muted ? 'mute' : t.adjustment > 0 ? 'boost' : 'clear'}
                    options={[{ value: 'mute', label: 'Mute' }, { value: 'clear', label: 'None' }, { value: 'boost', label: 'Boost' }]} onChange={(rule) => void set(t, rule)} />
        </Row>
      ))}
      {data?.topics.length === 0 && <Text style={[type.phoneSmall, { color: colors.textMuted }]}>No topics yet. They come with the first articles.</Text>}
      <Button onPress={() => void tidy()} style={styles.space}>Tidy topics</Button>
    </Panel>
  );
}

/** What the model is told, and the parts you may change. Not the whole prompt: dropping a placeholder does not fail, it scores an article the model never saw. */
function Prompts() {
  const { colors, type } = useDs();
  const { client } = useSession();
  const { data, setData, error, reload } = useLoad(() => client.promptSettings());
  const muted = [type.phoneSmall, { color: colors.textMuted }];
  return (
    <Panel title="Prompts" sub="Sent to the model with every article. These parts are yours to change." loading={!data} error={error} onRetry={() => void reload()}>
      {data?.slots.map((slot, i) => <Slot key={`${slot.id}:${slot.value}`} first={i === 0} slot={slot} onSave={async (v) => setData(await client.savePrompt(slot.id, v))} />)}
      <Text accessibilityRole="header" style={[type.titleItem, styles.space, { color: colors.text }]}>What is sent</Text>
      <Text style={muted}>The whole text, with a real article. The model log cuts it short.</Text>
      {data?.rendered.map((r, i) => <Fold key={r.id} first={i === 0} title={r.label} note={`${r.text.length} characters`}><Mono>{r.text}</Mono></Fold>)}
      <Fold title="What always stays">{data?.locked.map((w) => <Text key={w} style={muted}>{w}</Text>)}</Fold>
    </Panel>
  );
}

function Slot({ slot, first, onSave }: { slot: PromptSlot; first: boolean; onSave: (value: string) => Promise<void> }) {
  const { colors, type } = useDs();
  const toast = useToast();
  const [draft, setDraft] = useState(slot.value);
  const [error, setError] = useState<string | null>(null);
  const save = async (value: string, done: string) => {
    setError(null);
    try { await onSave(value); toast(done); } catch (e: unknown) { setError(describeError(e)); }
  };
  return (
    <Fold first={first} title={slot.label} note={slot.is_default ? undefined : 'Changed'}>
      <Text style={[type.phoneSmall, { color: colors.textMuted }]}>{slot.help}</Text>
      <Field multiline ariaLabel={slot.label} value={draft} onChangeText={setDraft} error={error} style={styles.space} />
      <View style={styles.buttons}>
        <Button variant="primary" onPress={() => void save(draft, 'Saved the prompt.')}>Save prompt</Button>
        {/* Empty goes back to the built-in text, so there is no way to end up with none. */}
        <Button disabled={slot.is_default} onPress={() => confirm('Use the original text?', `Your version of "${slot.label}" is replaced.`, 'Use the original', () => void save('', 'Went back to the original text.'))}>Use the original</Button>
      </View>
    </Fold>
  );
}

const styles = StyleSheet.create({
  space: { marginTop: 12 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
});
