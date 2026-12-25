import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { HistogramBucket } from '@shared/api';

import { plural } from '../article';
import { Button, Card, Field, Loading, Note, Page, PageHead, Panel, Segments, useDs, useToast } from '../ds';
import { describeError } from '../errors';
import { useLoad } from '../hooks/useLoad';
import { allBelowThreshold, barFraction, formatPercent, formatScore, runSecondsLabel } from '../insights';
import { useSession } from '../session';

const widthOf = (fraction: number) => `${(fraction * 100).toFixed(2)}%` as `${number}%`;

/** Is the ranking any good? Measured against your votes. */
export function InsightsScreen({ top, bottom, back }: { top: number; bottom: number; back?: { label: string; onPress: () => void } }) {
  const { colors, type } = useDs();
  const { client } = useSession();
  const toast = useToast();
  const { data, error, reload } = useLoad(() => client.insights());
  // The field's own text: a number that reformats itself would fight someone typing "0.4".
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const apply = async (next: number) => {
    setProblem(null);
    try {
      const { threshold } = await client.applyThreshold(next);
      setDraft(null);
      toast(`Set the limit to ${threshold}.`);
      await reload();
    } catch (e: unknown) { setProblem(describeError(e)); }
  };
  const body = [type.phoneBody, { color: colors.text }];
  const muted = [type.phoneSmall, { color: colors.textMuted }];
  const head = <PageHead title="Your stats" note="How well the scores match what you like" back={back} />;

  if (!data) {
    return (
      <Page top={top} bottom={bottom}>
        {head}
        {error ? <Note tone="error" title="Could not load your stats." action={<Button onPress={() => void reload()}>Try again</Button>}>{error}</Note> : <Card><Loading rows={5} height={40} /></Card>}
      </Page>
    );
  }
  const { agreement: a, suggestion, pipeline: p } = data;
  const value = draft ?? formatScore(data.threshold);
  const number = parseFloat(value);
  const canUndo = data.threshold_previous !== null && data.threshold_previous !== data.threshold;

  return (
    <Page top={top} bottom={bottom}>
      {head}
      {/* A run that scored 0 articles in no time failed. Only here is the reason shown. */}
      {data.llm_error && <Note tone="error" title="The last run failed.">{data.llm_error}</Note>}
      <Scores buckets={data.histogram} threshold={data.threshold} />
      <Panel title="Your votes">
        {a.rate === null ? <Text style={muted}>You have not voted yet, so there is nothing to compare.</Text> : (
          <View style={styles.agreement}>
            <Text style={[type.numberLarge, { color: colors.text }]}>{formatPercent(a.rate)}</Text>
            <Text style={[body, styles.grow]}>
              {`of your ${plural(a.votes, 'vote')} agree with the score. ${a.likes_ok} of ${plural(a.likes, 'like')} are above the limit, and ${a.dislikes_ok} of ${plural(a.dislikes, 'dislike')} below it.`}
            </Text>
          </View>
        )}
      </Panel>
      <Panel title="Score limit" sub="Articles under it are hidden.">
        {suggestion && suggestion.threshold !== data.threshold && (
          <Note title={`Suggested: ${formatScore(suggestion.threshold)}`} action={<Button variant="primary" label="Use the suggested limit" onPress={() => void apply(suggestion.threshold)}>Use it</Button>}>
            {`It would agree with ${suggestion.rate}% of your votes.`}
          </Note>
        )}
        {allBelowThreshold(data.histogram, data.threshold) && <Note tone="warn">Every scored article is below this limit, so your list will be empty. Set a lower one.</Note>}
        <Field label="Limit" hint="From 0 to 1" keyboardType="decimal-pad" maxLength={4} value={value} onChangeText={setDraft} error={problem} style={styles.space} />
        {/* Always a way back: a limit that hides everything must not be a one-way door. */}
        <View style={styles.buttons}>
          <Button disabled={!Number.isFinite(number)} onPress={() => void apply(number)}>Set limit</Button>
          {canUndo && <Button onPress={() => void apply(data.threshold_previous!)}>{`Undo, back to ${formatScore(data.threshold_previous!)}`}</Button>}
          <Button disabled={data.threshold === data.threshold_default} onPress={() => void apply(data.threshold_default)}>{`Use the default, ${formatScore(data.threshold_default)}`}</Button>
        </View>
      </Panel>
      <Votes title="By feed" sub="A feed you never like is a feed to drop." rows={data.per_feed.map((f) => ({ name: f.feed, ...f }))} />
      <Votes title="By topic" rows={data.per_topic.map((t) => ({ name: t.topic, ...t }))} />
      <Panel title="Articles">
        {([['Ready', p.ready], ['Waiting for a score', p.unscored], ['Waiting for a summary', p.unsummarized], ['Hidden', p.hidden], ['In total', p.total]] as const).map(([k, v]) => (
          <View key={k} accessible style={styles.fact}><Text style={[body, styles.grow]}>{k}</Text><Text style={[type.number, { color: colors.text }]}>{v}</Text></View>
        ))}
      </Panel>
      <Panel title="Recent runs">
        {data.runs.length === 0 && <Text style={muted}>No runs yet.</Text>}
        {data.runs.map((r, i) => (
          <View key={r.started_at ?? i} accessible style={[styles.run, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }]}>
            <Text style={body}>
              {r.skipped ? 'Skipped, another run was busy' : `${r.scored_n} scored, ${r.summarized_n} summarized`}
              {r.errors_n > 0 ? `, ${plural(r.errors_n, 'error')}` : ''}
            </Text>
            <Text style={muted}>{[(r.finished_at ?? r.started_at ?? '').slice(0, 16).replace('T', ' '), r.seconds !== null && runSecondsLabel(r.seconds)].filter(Boolean).join(', ')}</Text>
          </View>
        ))}
      </Panel>
    </Page>
  );
}

const range = (b: HistogramBucket) => `${formatScore(b.lo)} to ${formatScore(b.hi)}`;

/** Where every scored article landed. The bars left of the line are hidden. */
function Scores({ buckets, threshold }: { buckets: HistogramBucket[]; threshold: number }) {
  const { colors, type } = useDs();
  const [as, setAs] = useState<'chart' | 'table'>('chart');
  // Scaled to the tallest bar: these are counts, with no natural top.
  const peak = Math.max(1, ...buckets.map((b) => b.n));
  const small = [type.micro, { color: colors.textMuted }];
  return (
    <Card>
      <View style={styles.chartHead}>
        <Text accessibilityRole="header" style={[type.phoneSection, styles.grow, { color: colors.text }]}>Scores</Text>
        <Segments label="Show scores as" value={as} options={[{ value: 'chart', label: 'Chart' }, { value: 'table', label: 'Table' }]} onChange={setAs} />
      </View>
      <Text style={[type.phoneSmall, { color: colors.textMuted }]}>{`Every scored article. Those left of the line, under ${formatScore(threshold)}, are hidden.`}</Text>
      {as === 'chart' ? (
        <View accessible accessibilityRole="image" accessibilityLabel={`Articles by score. The fullest group has ${peak}.`} style={styles.chart}>
          <Text style={small}>{plural(peak, 'article')}</Text>
          <View style={[styles.bars, { borderBottomColor: colors.lineStrong }]}>
            {buckets.map((b) => <View key={b.lo} style={[styles.bar, { height: widthOf(barFraction(b.n, peak)), backgroundColor: b.hi <= threshold ? colors.chartOther : colors.accentFill }]} />)}
            <View style={[styles.limit, { left: widthOf(barFraction(threshold, 1)), backgroundColor: colors.text }]} />
          </View>
          <View style={styles.axis}><Text style={small}>0</Text><Text style={small}>0.5</Text><Text style={small}>1</Text></View>
        </View>
      ) : buckets.map((b) => (
        <View key={b.lo} accessible style={styles.fact}><Text style={[type.phoneBody, styles.grow, { color: colors.text }]}>{range(b)}</Text><Text style={[type.number, { color: colors.text }]}>{b.n}</Text></View>
      ))}
    </Card>
  );
}

/** Likes against dislikes, with the numbers beside the names. */
function Votes({ title, sub, rows }: { title: string; sub?: string; rows: { name: string; likes: number; dislikes: number; articles?: number }[] }) {
  const { colors, type } = useDs();
  const peak = Math.max(1, ...rows.map((r) => r.likes + r.dislikes));
  const small = [type.phoneSmall, { color: colors.textMuted }];
  return (
    <Panel title={title} sub={sub}>
      {rows.length === 0 && <Text style={small}>No votes yet.</Text>}
      {rows.length > 0 && (
        <View style={styles.legend}>
          <View style={[styles.key, { backgroundColor: colors.chart1 }]} /><Text style={small}>Likes</Text>
          <View style={[styles.key, styles.keyGap, { backgroundColor: colors.chart2 }]} /><Text style={small}>Dislikes</Text>
        </View>
      )}
      {rows.map((r) => (
        <View key={r.name} accessible style={styles.vote}>
          <Text style={[type.phoneBody, { color: colors.text }]}>{r.name}</Text>
          <View style={styles.voteBar}>
            <View style={{ width: widthOf(barFraction(r.likes, peak)), backgroundColor: colors.chart1 }} />
            <View style={{ width: widthOf(barFraction(r.dislikes, peak)), backgroundColor: colors.chart2 }} />
          </View>
          <Text style={small}>{[plural(r.likes, 'like'), plural(r.dislikes, 'dislike'), r.articles !== undefined && plural(r.articles, 'article')].filter(Boolean).join(', ')}</Text>
        </View>
      ))}
    </Panel>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  space: { marginTop: 12 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  agreement: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingTop: 8 },
  fact: { flexDirection: 'row', alignItems: 'center', minHeight: 36 },
  run: { paddingVertical: 10 },
  chartHead: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 6 },
  chart: { paddingTop: 10, gap: 4 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 150, borderBottomWidth: 1 },
  bar: { flex: 1, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  limit: { position: 'absolute', top: 0, bottom: 0, width: 2 },
  axis: { flexDirection: 'row', justifyContent: 'space-between' },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4 },
  key: { width: 10, height: 10, borderRadius: 3 },
  keyGap: { marginLeft: 10 },
  vote: { paddingVertical: 8, gap: 4 },
  voteBar: { flexDirection: 'row', gap: 2, height: 8, borderRadius: 4, overflow: 'hidden' },
});
