import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import type {
  ModelSettingsWithReason,
  OllamaSettings,
  PromptSettings,
  ReaderSettings,
  RetentionSettings,
  TopicRule,
} from '@shared/api';

import { describeError } from '../errors';
import { useSession } from '../session';
import {
  CLEAR_READ_MESSAGE,
  configuredModelMissing,
  notInstalledOption,
  parsePort,
  parseRetentionDays,
  pruneMessage,
  serverBusy,
} from '../settings';
import type { AppColors } from '../theme';
import { font, radius, space, useColors } from '../theme';

/** Prompt text and rendered prompts are code the reader proofreads; the web
 *  uses a monospace pre. Each platform's own mono face — there is no shared name. */
const MONO = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }) ?? 'monospace';

/** The web's boost step, kept visible because the server takes it per request. */
const TOPIC_BOOST_ADJUSTMENT = 0.1;

/**
 * Settings on the phone — the web's six panels in the same order and wording:
 * LLM server, Models, Reading, Retention, Topic rules, Prompts. Admin-only
 * end to end as there: this screen is only reachable from an admin's menu, and
 * every endpoint behind it checks again. Hiding a control is not a permission.
 *
 * Each panel loads on its own and shows its own failure: one dead endpoint
 * must not blank the five that answer. Selects become lists to tap; nothing
 * deletes or resets without asking first, with the web's words.
 */
export function SettingsScreen() {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.heading}>LLM server</Text>
      <OllamaPanel />
      <Text style={styles.heading}>Models</Text>
      <ModelsPanel />
      <Text style={styles.heading}>Reading</Text>
      <ReaderPanel />
      <Text style={styles.heading}>Retention</Text>
      <RetentionPanel />
      <Text style={styles.heading}>Topic rules</Text>
      <TopicsPanel />
      <Text style={styles.heading}>Prompts</Text>
      <PromptsPanel />
    </ScrollView>
  );
}

/** A panel that had not loaded yet says so, and a panel whose load failed says why. */
function PanelState({ error }: { error: string | null }) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  return error ? <Text style={styles.error}>{error}</Text> : <Text style={styles.muted}>Loading…</Text>;
}

/** A label with an On/Off control — the web's settings-toggle checkbox. */
function ToggleRow({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      style={({ pressed }) => [styles.toggleRow, pressed && styles.pressed]}
    >
      <Text style={[styles.text, styles.flex]}>{label}</Text>
      <Text style={[styles.toggleValue, on && styles.toggleValueOn]}>{on ? 'On' : 'Off'}</Text>
    </Pressable>
  );
}

/** A value chosen from a small list that opens in place — the web's select. */
function ChoiceList({
  options,
  current,
  onPick,
}: {
  options: { value: string; label: string }[];
  current: string;
  onPick: (value: string) => void;
}) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  return (
    <View style={styles.choices}>
      {options.map((o) => (
        <Pressable
          key={o.value || '(default)'}
          onPress={() => onPick(o.value)}
          accessibilityRole="button"
          style={({ pressed }) => [
            styles.choiceRow,
            o.value === current && styles.choiceOn,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.text}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function OllamaPanel() {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { client } = useSession();
  const [state, setState] = useState<OllamaSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [host, setHost] = useState('');
  const [port, setPort] = useState('');
  const [probe, setProbe] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    client
      .ollamaSettings()
      .then((s) => {
        if (!alive) return;
        setState(s);
        setHost(s.host);
        setPort(s.port);
      })
      .catch((e: unknown) => alive && setLoadError(describeError(e)));
    return () => {
      alive = false;
    };
  }, [client]);

  if (!state) return <PanelState error={loadError} />;

  const save = async () => {
    setError(null);
    const parsedPort = parsePort(port);
    if (!parsedPort.ok) {
      setError(parsedPort.error);
      return;
    }
    try {
      setState(await client.saveOllama(host.trim(), port.trim()));
    } catch (e: unknown) {
      setError(describeError(e));
    }
  };

  // Tests what is in the boxes, not what is stored: saving first and testing
  // after is how a working setup gets replaced by a broken one.
  const test = async () => {
    setProbe('Testing…');
    try {
      const r = await client.testOllama(host.trim(), port.trim());
      setProbe(r.message);
    } catch (e: unknown) {
      setProbe(describeError(e));
    }
  };

  return (
    <>
      <Text style={styles.muted}>
        {state.using_env
          ? `Blank, so the environment is used: ${state.env_base}`
          : `In use: ${state.active_base}`}
      </Text>
      <TextInput
        value={host}
        onChangeText={setHost}
        placeholder="host"
        placeholderTextColor={c.inkMuted}
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.input}
      />
      <TextInput
        value={port}
        onChangeText={setPort}
        placeholder="port"
        placeholderTextColor={c.inkMuted}
        keyboardType="number-pad"
        maxLength={5}
        style={styles.input}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {probe ? <Text style={styles.ok}>{probe}</Text> : null}
      <View style={styles.rowWrap}>
        <Pressable
          onPress={() => void save()}
          accessibilityRole="button"
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
        >
          <Text style={styles.buttonLabel}>Save</Text>
        </Pressable>
        <Pressable
          onPress={() => void test()}
          accessibilityRole="button"
          style={({ pressed }) => [styles.buttonOutline, pressed && styles.pressed]}
        >
          <Text style={styles.buttonOutlineLabel}>Test connection</Text>
        </Pressable>
      </View>
    </>
  );
}

function ModelsPanel() {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { client } = useSession();
  const [state, setState] = useState<ModelSettingsWithReason | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Which job's model list is open; the web has a select per row.
  const [choosing, setChoosing] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    client
      .modelSettings()
      .then((s) => alive && setState(s))
      .catch((e: unknown) => alive && setLoadError(describeError(e)));
    return () => {
      alive = false;
    };
  }, [client]);

  const choose = async (id: string, model: string) => {
    setChoosing(null);
    try {
      setState(await client.saveModels({ [id]: model }));
    } catch (e: unknown) {
      // The row keeps showing what the server is actually using.
      setLoadError(describeError(e));
    }
  };

  if (!state) return <PanelState error={loadError} />;

  const unreachable = state.installed.length === 0;
  // The server says why it could not be listed, in the same words as Test
  // connection. Busy is not dead: it asks for patience, and it must not read
  // like a broken setup that needs fixing.
  const problem = state.installed_error || '';
  const busy = serverBusy(problem);

  return (
    <>
      {unreachable ? (
        <Text style={styles.error}>
          {problem || 'Could not reach the LLM server, so the installed models are unknown.'}{' '}
          {busy
            ? 'Nothing has been changed: your saved model choices stay as they are until it answers again.'
            : 'Check the connection above — a model configured here but not installed there fails silently on every call.'}
        </Text>
      ) : null}
      {/* The most load-bearing paragraph in Settings: it is the knowledge that
          stops someone picking a model that fails on every call. */}
      <Text style={styles.muted}>
        Each job can use a different model, chosen from what your LLM server actually has.
        Recommendations weigh two things: whether the job needs structured JSON, and whether it
        runs on every article or only occasionally. <Text style={styles.strong}>Reasoning models</Text>{' '}
        (gpt-oss, deepseek-r1 and similar) spend their output budget thinking before answering —
        fatal for the JSON jobs, expensive per article, and the best choice for the rare
        free-text ones.
      </Text>
      {state.actions.map((a) => {
        // Blank is a real choice, not a placeholder: it clears the setting and
        // lets the job fall back. Saying what it resolves to is the difference
        // between "set" and "defaulting". The explicit model stays in the list
        // when absent rather than being silently swapped out.
        const options = [
          { value: '', label: a.inherited ? `Default (${a.current})` : 'Default' },
          ...state.installed.map((m) => ({
            value: m,
            label: m === a.recommended ? `${m} — recommended` : m,
          })),
          ...(notInstalledOption(a.explicit, state.installed)
            ? [{ value: a.explicit, label: `${a.explicit} — not installed` }]
            : []),
        ];
        return (
          <View key={a.id} style={styles.actionBlock}>
            <View style={styles.rowWrap}>
              <Text style={[styles.text, styles.strong]}>{a.label}</Text>
              {a.json_output ? <Text style={styles.chip}>JSON</Text> : null}
              {a.heavy ? <Text style={styles.chip}>every article</Text> : null}
            </View>
            <Text style={styles.muted}>{a.description}</Text>
            <Text style={styles.muted}>{a.guidance}</Text>
            <Pressable
              onPress={() => setChoosing(choosing === a.id ? null : a.id)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.currentRow, pressed && styles.pressed]}
            >
              <Text style={styles.muted}>Model</Text>
              <Text style={styles.text} numberOfLines={1}>
                {a.explicit === '' ? `Default${a.inherited ? ` (${a.current})` : ''}` : a.explicit} ▾
              </Text>
            </Pressable>
            {choosing === a.id ? (
              <ChoiceList options={options} current={a.explicit} onPick={(m) => void choose(a.id, m)} />
            ) : null}
            {configuredModelMissing(a) ? (
              <Text style={styles.error}>
                <Text style={styles.strong}>{a.current}</Text> is not installed on this LLM
                server, so this job fails every time. Pick one of the models listed.
              </Text>
            ) : null}
            {a.suboptimal ? (
              <Text style={styles.warn}>
                {a.current} reasons before answering, which suits this job poorly.{' '}
                {a.recommended ? `Try ${a.recommended} — ${a.why}` : ''}
              </Text>
            ) : null}
            {!a.suboptimal && a.recommended && a.recommended !== a.current ? (
              <Text style={styles.muted}>Suggested: {a.recommended} — {a.why}</Text>
            ) : null}
          </View>
        );
      })}
      <Pressable
        disabled={unreachable}
        onPress={async () => {
          try {
            await client.useRecommendedModels();
            setState(await client.modelSettings());
          } catch (e: unknown) {
            setLoadError(describeError(e));
          }
        }}
        accessibilityRole="button"
        style={({ pressed }) => [
          styles.buttonOutline,
          unreachable && styles.disabled,
          pressed && styles.pressed,
        ]}
      >
        <Text style={styles.buttonOutlineLabel}>Apply every recommendation</Text>
      </Pressable>
    </>
  );
}

function ReaderPanel() {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { client } = useSession();
  const [state, setState] = useState<ReaderSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [modesOpen, setModesOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    client
      .readerSettings()
      .then((s) => alive && setState(s))
      .catch((e: unknown) => alive && setLoadError(describeError(e)));
    return () => {
      alive = false;
    };
  }, [client]);

  const save = async (patch: Partial<ReaderSettings>) => {
    try {
      setState(await client.saveReaderSettings(patch));
      setLoadError(null);
    } catch (e: unknown) {
      setLoadError(describeError(e));
    }
  };

  if (!state) return <PanelState error={loadError} />;

  return (
    <>
      <ToggleRow
        label="Rewrite clickbait headlines"
        on={state.declickbait}
        onPress={() => void save({ declickbait: !state.declickbait })}
      />
      <Pressable
        onPress={() => setModesOpen((v) => !v)}
        accessibilityRole="button"
        style={({ pressed }) => [styles.toggleRow, pressed && styles.pressed]}
      >
        <Text style={[styles.text, styles.flex]}>Article padding</Text>
        <Text style={styles.text}>{state.content_filter_mode} ▾</Text>
      </Pressable>
      {modesOpen ? (
        <ChoiceList
          options={state.content_filter_modes.map((m) => ({ value: m, label: m }))}
          current={state.content_filter_mode}
          onPick={(m) => {
            setModesOpen(false);
            void save({ content_filter_mode: m });
          }}
        />
      ) : null}
      <ToggleRow
        label="Use the model to find padding as well as the regex"
        on={state.content_filter_llm}
        onPress={() => void save({ content_filter_llm: !state.content_filter_llm })}
      />
      <ToggleRow
        label="Notify about high-scoring articles"
        on={state.notify_high_score}
        onPress={() => void save({ notify_high_score: !state.notify_high_score })}
      />
    </>
  );
}

function RetentionPanel() {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { client } = useSession();
  const [state, setState] = useState<RetentionSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // The field's own text, not the stored number — same reason as Insights.
  const [days, setDays] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      client
        .retentionSettings()
        .then((s) => {
          setState(s);
          setDays(String(s.days));
        })
        .catch((e: unknown) => setLoadError(describeError(e))),
    [client],
  );
  useEffect(() => void load(), [load]);

  if (!state) return <PanelState error={loadError} />;

  const prune = async () => {
    setError(null);
    try {
      const { removed } = await client.pruneNow();
      setNote(`${removed} articles deleted.`);
      await load();
    } catch (e: unknown) {
      setError(describeError(e));
    }
  };

  return (
    <>
      <Text style={styles.muted}>
        {state.preview.articles} of {state.preview.total} articles are older than{' '}
        {state.days} days. {state.preview.saved} saved articles are never pruned.
      </Text>
      <View style={styles.rowWrap}>
        <TextInput
          value={days}
          onChangeText={setDays}
          keyboardType="number-pad"
          maxLength={5}
          style={[styles.input, styles.flex]}
        />
        <Pressable
          onPress={async () => {
            setError(null);
            const parsed = parseRetentionDays(days);
            if (!parsed.ok) {
              setError(parsed.error);
              return;
            }
            try {
              setState(await client.saveRetention({ days: parsed.value }));
            } catch (e: unknown) {
              setError(describeError(e));
            }
          }}
          accessibilityRole="button"
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
        >
          <Text style={styles.buttonLabel}>Save</Text>
        </Pressable>
      </View>
      <ToggleRow
        label="I understand this deletes articles permanently"
        on={state.confirmed}
        onPress={() =>
          void client
            .saveRetention({ confirmed: !state.confirmed })
            .then(setState)
            .catch((e: unknown) => setError(describeError(e)))
        }
      />
      {/* Ships inert on purpose: the default window is shorter than most
          existing corpora, so the first run would take nearly everything. */}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {note ? <Text style={styles.ok}>{note}</Text> : null}
      <View style={styles.rowWrap}>
        <Pressable
          disabled={!state.confirmed}
          onPress={() =>
            Alert.alert('Prune now?', pruneMessage(state.preview.articles), [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Prune', style: 'destructive', onPress: () => void prune() },
            ])
          }
          accessibilityRole="button"
          style={({ pressed }) => [
            styles.buttonOutlineDanger,
            !state.confirmed && styles.disabled,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.buttonDangerLabel}>Prune now</Text>
        </Pressable>
        <Pressable
          onPress={() =>
            Alert.alert('Clear read?', CLEAR_READ_MESSAGE, [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Clear read',
                style: 'destructive',
                onPress: () =>
                  void client
                    .clearRead()
                    .then(({ cleared }) => setNote(`${cleared} cleared.`))
                    .catch((e: unknown) => setError(describeError(e))),
              },
            ])
          }
          accessibilityRole="button"
          style={({ pressed }) => [styles.buttonOutlineDanger, pressed && styles.pressed]}
        >
          <Text style={styles.buttonDangerLabel}>Clear read for everyone</Text>
        </Pressable>
      </View>
    </>
  );
}

function TopicsPanel() {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { client } = useSession();
  const [topics, setTopics] = useState<TopicRule[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(
    () =>
      client
        .topicRules()
        .then((r) => setTopics(r.topics))
        .catch((e: unknown) => setLoadError(describeError(e))),
    [client],
  );
  useEffect(() => void load(), [load]);

  const set = async (action: 'mute' | 'boost' | 'clear', topic: string) => {
    try {
      const r = await client.setTopicRule(
        action,
        topic,
        action === 'boost' ? TOPIC_BOOST_ADJUSTMENT : undefined,
      );
      // Only after the server agrees — a row lit up on a failed call is a lie.
      setTopics(r.topics);
      setLoadError(null);
    } catch (e: unknown) {
      setLoadError(describeError(e));
    }
  };

  return (
    <>
      <Text style={styles.muted}>
        These apply to everyone. Your own preferences live on your profile.
      </Text>
      {note ? <Text style={styles.ok}>{note}</Text> : null}
      {topics.slice(0, 30).map((t) => (
        <View key={t.topic} style={styles.listRow}>
          <Text style={[styles.text, styles.flex]}>{t.topic}</Text>
          <Text style={styles.muted}>{t.articles}</Text>
          <Pressable
            onPress={() => void set('mute', t.topic)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Mute ${t.topic}`}
            style={[styles.stance, t.muted && styles.stanceOn]}
          >
            <Text style={styles.text}>Mute</Text>
          </Pressable>
          <Pressable
            onPress={() => void set('boost', t.topic)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Boost ${t.topic}`}
            style={[styles.stance, t.adjustment > 0 && styles.stanceOn]}
          >
            <Text style={styles.text}>Boost</Text>
          </Pressable>
          {/* Removing a rule changes what every reader sees — it asks first. */}
          <Pressable
            onPress={() =>
              Alert.alert('Clear the rule?', `Remove the rule for ${t.topic}? It stops affecting everyone’s scores.`, [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Clear',
                  style: 'destructive',
                  onPress: () => void set('clear', t.topic),
                },
              ])
            }
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Clear rule for ${t.topic}`}
            style={styles.stance}
          >
            <Text style={styles.text}>Clear</Text>
          </Pressable>
        </View>
      ))}
      {topics.length === 0 ? <Text style={styles.muted}>No topic rules yet.</Text> : null}
      {loadError ? <Text style={styles.error}>{loadError}</Text> : null}
      <Pressable
        onPress={() =>
          void client
            .tidyTopics()
            .then(({ renormalized }) => {
              setNote(`${renormalized} articles re-tagged.`);
              void load();
            })
            .catch((e: unknown) => setLoadError(describeError(e)))
        }
        accessibilityRole="button"
        style={({ pressed }) => [styles.buttonOutline, pressed && styles.pressed]}
      >
        <Text style={styles.buttonOutlineLabel}>Tidy existing topics</Text>
      </Pressable>
    </>
  );
}

function PromptsPanel() {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { client } = useSession();
  const [state, setState] = useState<PromptSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [shown, setShown] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    client
      .promptSettings()
      .then((p) => {
        if (!alive) return;
        setState(p);
        setDraft(Object.fromEntries(p.slots.map((s) => [s.id, s.value])));
      })
      .catch((e: unknown) => alive && setLoadError(describeError(e)));
    return () => {
      alive = false;
    };
  }, [client]);

  const save = async (slot: string, value: string) => {
    setError(null);
    setSaved(null);
    try {
      const next = await client.savePrompt(slot, value);
      setState(next);
      setDraft(Object.fromEntries(next.slots.map((s) => [s.id, s.value])));
      setSaved(slot);
    } catch (e: unknown) {
      // The server renders the real prompts and refuses a lost placeholder —
      // its words are the whole explanation.
      setError(describeError(e));
    }
  };

  if (!state) return <PanelState error={loadError} />;

  return (
    <>
      {/* Deliberately not an editor over the whole prompt: they are templates,
          and dropping {title} does not raise — it produces a confident score
          for an article the model never saw. */}
      <Text style={styles.muted}>
        These are sent to the model on every article. The parts below are judgement calls and
        yours to change; the rest of each template is not editable, because an edit that drops a
        placeholder does not fail loudly — it scores an article the model never saw.
      </Text>
      {state.locked.map((w) => (
        <Text key={w} style={styles.muted}>Kept: {w}</Text>
      ))}
      {error ? <Text style={styles.error}>{error}</Text> : null}

      {state.slots.map((slot) => (
        <View key={slot.id} style={styles.actionBlock}>
          <View style={styles.rowWrap}>
            <Text style={[styles.text, styles.strong]}>{slot.label}</Text>
            {!slot.is_default ? <Text style={styles.chip}>edited</Text> : null}
          </View>
          <Text style={styles.muted}>{slot.help}</Text>
          <TextInput
            value={draft[slot.id] ?? ''}
            onChangeText={(v) => {
              setDraft((d) => ({ ...d, [slot.id]: v }));
              setSaved(null);
              setError(null);
            }}
            multiline
            textAlignVertical="top"
            style={[styles.textarea, styles.mono]}
          />
          <View style={styles.rowWrap}>
            <Pressable
              onPress={() => void save(slot.id, draft[slot.id] ?? '')}
              accessibilityRole="button"
              style={({ pressed }) => [styles.button, pressed && styles.pressed]}
            >
              <Text style={styles.buttonLabel}>Save</Text>
            </Pressable>
            {/* Empty resets rather than blanking: a cleared slot falls back to
                the built-in text, so there is no way to end up with none. */}
            <Pressable
              disabled={slot.is_default}
              onPress={() =>
                Alert.alert('Reset to default?', `Your edit of “${slot.label}” is replaced by the built-in text.`, [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Reset',
                    style: 'destructive',
                    onPress: () => void save(slot.id, ''),
                  },
                ])
              }
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.buttonOutline,
                slot.is_default && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.buttonOutlineLabel}>Reset to default</Text>
            </Pressable>
            {saved === slot.id ? <Text style={styles.ok}>Saved.</Text> : null}
          </View>
        </View>
      ))}

      <Text style={styles.subheading}>What is actually sent</Text>
      <Text style={styles.muted}>
        Rendered with a real article. The LLM server log truncates at 1,500 characters and the
        scoring prompt is about twice that, so this is the only place the whole thing is visible.
      </Text>
      {state.rendered.map((r) => (
        <View key={r.id}>
          <Pressable
            onPress={() => setShown(shown === r.id ? null : r.id)}
            accessibilityRole="button"
            style={({ pressed }) => [styles.choiceRow, pressed && styles.pressed]}
          >
            <Text style={styles.text}>
              {shown === r.id ? '▾' : '▸'} {r.label} ({r.text.length} chars)
            </Text>
          </Pressable>
          {shown === r.id ? (
            <Text selectable style={[styles.mono, styles.rendered]}>
              {r.text}
            </Text>
          ) : null}
        </View>
      ))}
    </>
  );
}

function makeStyles(c: AppColors) {
  return StyleSheet.create({
    content: { padding: space.lg, gap: space.sm, paddingBottom: space.xl * 2 },
    heading: {
      fontSize: font.title,
      fontWeight: '700',
      color: c.ink,
      marginTop: space.xl,
      marginBottom: space.sm,
    },
    subheading: {
      fontSize: font.body,
      fontWeight: '700',
      color: c.ink,
      marginTop: space.lg,
      marginBottom: space.xs,
    },
    text: { fontSize: font.body, color: c.ink },
    strong: { fontWeight: '700' },
    muted: { fontSize: font.small, color: c.inkMuted },
    ok: { fontSize: font.small, color: c.saved },
    error: { fontSize: font.small, color: c.danger },
    warn: { fontSize: font.small, color: c.goldSoft },
    chip: {
      fontSize: font.tiny,
      color: c.ink,
      backgroundColor: c.surface2,
      borderRadius: radius.pill,
      paddingHorizontal: space.sm,
      paddingVertical: space.xs,
      overflow: 'hidden',
    },
    rowWrap: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm },
    flex: { flex: 1 },
    toggleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      paddingVertical: space.sm,
    },
    toggleValue: { fontSize: font.small, color: c.inkMuted, fontWeight: '600' },
    toggleValueOn: { color: c.accent },
    choices: {
      backgroundColor: c.surface,
      borderRadius: radius.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.hairlineStrong,
      overflow: 'hidden',
      marginVertical: space.xs,
    },
    choiceRow: {
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      borderBottomColor: c.hairline,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    choiceOn: { backgroundColor: c.surface2 },
    actionBlock: { gap: space.xs, marginTop: space.md },
    currentRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      borderColor: c.hairlineStrong,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      backgroundColor: c.surface,
    },
    input: {
      borderColor: c.hairlineStrong,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius.md,
      padding: space.md,
      fontSize: font.body,
      color: c.ink,
      backgroundColor: c.surface,
      marginTop: space.xs,
    },
    textarea: {
      borderColor: c.hairlineStrong,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius.md,
      padding: space.md,
      fontSize: font.small,
      color: c.ink,
      backgroundColor: c.surface,
      minHeight: 120,
    },
    mono: { fontFamily: MONO },
    rendered: { fontSize: font.tiny, lineHeight: 16 },
    button: {
      backgroundColor: c.accent,
      borderRadius: radius.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
    },
    buttonLabel: { color: c.bg, fontSize: font.body, fontWeight: '600' },
    buttonOutline: {
      borderColor: c.accent,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
    },
    buttonOutlineLabel: { color: c.accent, fontSize: font.body },
    buttonOutlineDanger: {
      borderColor: c.danger,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
    },
    buttonDangerLabel: { color: c.danger, fontSize: font.body },
    pressed: { opacity: 0.7 },
    disabled: { opacity: 0.5 },
    listRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      paddingVertical: space.sm,
      borderBottomColor: c.hairlineStrong,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    stance: {
      borderRadius: radius.sm,
      paddingHorizontal: space.sm,
      paddingVertical: space.xs,
    },
    stanceOn: { backgroundColor: c.surface2 },
  });
}
