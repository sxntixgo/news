import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import type { Insights as InsightsData } from '@shared/api';

import { describeError } from '../errors';
import { allBelowThreshold, barFraction, formatPercent, formatScore, runSecondsLabel } from '../insights';
import { useSession } from '../session';
import type { AppColors } from '../theme';
import { font, radius, space, useColors } from '../theme';

/** A bar fraction as a layout width: React Native wants a percentage string. */
function widthOf(fraction: number): `${number}%` {
  return `${(fraction * 100).toFixed(2)}%` as `${number}%`;
}

/**
 * Is the ranking any good? Measured against your votes — the web's Insights
 * screen on the phone, same sections in the same order with the same numbers.
 * One API call for all seven panels, as on the web: they are only ever read
 * together. The SVG chart becomes bars of plain Views (an accent fill on a
 * `surface2` track, like/dislike split coloured as the web colours them); the
 * long tables become stacked rows with the label left and the numbers right.
 */
export function InsightsScreen() {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { client } = useSession();
  const [data, setData] = useState<InsightsData | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The field's own text, not the stored number: a controlled input that
  // reformatted mid-typing would fight the reader over "0.4" vs "0.40".
  const [draft, setDraft] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(
    () =>
      client
        .insights()
        .then((d) => {
          setData(d);
          // Seed the field from whatever is in force, so "Set" without typing
          // is a no-op rather than a way to store NaN.
          setDraft(formatScore(d.threshold));
        })
        .catch((e: unknown) => setError(describeError(e))),
    [client],
  );
  useEffect(() => void load(), [load]);

  const refresh = useCallback(() => {
    setRefreshing(true);
    void load().finally(() => setRefreshing(false));
  }, [load]);

  // One path for every way of changing it, so the note, the error and the
  // reload cannot drift between the suggestion button and the manual one.
  const apply = async (value: number) => {
    setError(null);
    try {
      const { threshold } = await client.applyThreshold(value);
      setNote(`Threshold set to ${threshold}.`);
      await load();
    } catch (e: unknown) {
      setError(describeError(e));
    }
  };

  // Scale the bars to the tallest, as the web's chart does — counts with no
  // natural ceiling, so a fixed one flattens every real distribution.
  const histPeak = Math.max(1, ...(data?.histogram ?? []).map((b) => b.n));
  const topicPeak = Math.max(1, ...(data?.per_topic ?? []).map((t) => t.likes + t.dislikes));

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
    >
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {note ? <Text style={styles.ok}>{note}</Text> : null}
      {!data ? (
        <Text style={styles.muted}>Loading…</Text>
      ) : (
        <>
          {/* A run reporting 0 scored in ~0s is a failing run, not an idle
              one. This is the only place that says why. */}
          {data.llm_error ? <Text style={styles.error}>Last LLM error: {data.llm_error}</Text> : null}

          <Text style={styles.heading}>Scores</Text>
          {/* The web draws a vertical line for the threshold; a row per bucket
              has no such line, so the sentence names the number directly. */}
          <Text style={styles.muted}>
            Where every scored article landed. The current threshold is{' '}
            {formatScore(data.threshold)} — anything below it is hidden.
          </Text>
          {data.histogram.map((b) => (
            <View key={b.lo} style={styles.barRow}>
              <Text style={styles.barLabel}>{formatScore(b.lo)}</Text>
              <View style={styles.track}>
                <View style={[styles.fill, { width: widthOf(barFraction(b.n, histPeak)), backgroundColor: c.accent }]} />
              </View>
              <Text style={styles.barValue}>{b.n}</Text>
            </View>
          ))}

          <Text style={styles.heading}>Agreement with your votes</Text>
          {data.agreement.rate === null ? (
            <Text style={styles.muted}>Nothing voted on yet, so there is nothing to measure.</Text>
          ) : (
            <Text style={styles.text}>
              <Text style={styles.strong}>{formatPercent(data.agreement.rate)}</Text> of your{' '}
              {data.agreement.votes} votes agreed with the score:{' '}
              {data.agreement.likes_ok} of {data.agreement.likes} likes scored above the
              threshold, {data.agreement.dislikes_ok} of {data.agreement.dislikes} dislikes
              below it.
            </Text>
          )}
          {data.suggestion && (
            <View style={styles.rowWrap}>
              <Text style={[styles.muted, styles.flex]}>
                A threshold of {formatScore(data.suggestion.threshold)} would agree{' '}
                {data.suggestion.rate}% of the time.
              </Text>
              <Pressable
                onPress={() => void apply(data.suggestion!.threshold)}
                accessibilityRole="button"
                style={({ pressed }) => [styles.buttonOutline, pressed && styles.pressed]}
              >
                <Text style={styles.buttonOutlineLabel}>Use it</Text>
              </Pressable>
            </View>
          )}

          {/* Set it directly, reset it, or undo the last change: a suggestion
              that hid everything must not be a one-way door. */}
          <Text style={styles.fieldLabel}>Threshold</Text>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            keyboardType="decimal-pad"
            maxLength={4}
            style={styles.input}
          />
          <View style={styles.rowWrap}>
            <Pressable
              disabled={!Number.isFinite(parseFloat(draft))}
              onPress={() => void apply(parseFloat(draft))}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.button,
                !Number.isFinite(parseFloat(draft)) && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.buttonLabel}>Set</Text>
            </Pressable>
            <Pressable
              disabled={data.threshold === data.threshold_default}
              onPress={() => void apply(data.threshold_default)}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.buttonOutline,
                data.threshold === data.threshold_default && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.buttonOutlineLabel}>
                Reset to default ({formatScore(data.threshold_default)})
              </Text>
            </Pressable>
            {data.threshold_previous !== null
              && data.threshold_previous !== data.threshold && (
              <Pressable
                onPress={() => void apply(data.threshold_previous!)}
                accessibilityRole="button"
                style={({ pressed }) => [styles.buttonOutline, pressed && styles.pressed]}
              >
                <Text style={styles.buttonOutlineLabel}>
                  Undo — back to {formatScore(data.threshold_previous)}
                </Text>
              </Pressable>
            )}
          </View>
          {/* The number alone does not tell you the list is about to empty.
              This is the state a reader actually got stuck in. */}
          {allBelowThreshold(data.histogram, data.threshold) && (
            <Text style={styles.error}>
              Every scored article is below this threshold, so the reading list will be
              empty. Lower it, then use “Rescore hidden”.
            </Text>
          )}

          <Text style={styles.heading}>By feed</Text>
          <Text style={styles.muted}>A feed you never like is a feed to drop.</Text>
          {data.per_feed.map((f) => (
            <View key={f.feed} style={styles.listRow}>
              <Text style={styles.rowMain}>{f.feed}</Text>
              <View style={styles.rightStack}>
                <Text style={styles.muted}>{f.articles} articles</Text>
                <Text style={styles.text}>
                  Likes {f.likes} · Dislikes {f.dislikes}
                </Text>
              </View>
            </View>
          ))}

          {/* The web's legend lists the topics under its unlabeled SVG; here
              every bar carries its own label, so there is nothing to repeat. */}
          <Text style={styles.heading}>By topic</Text>
          {data.per_topic.map((t) => (
            <View key={t.topic} style={styles.chartGroup}>
              <View style={styles.labelRow}>
                <Text style={styles.rowMain}>{t.topic}</Text>
                <Text style={styles.text}>
                  Likes {t.likes} · Dislikes {t.dislikes}
                </Text>
              </View>
              <View style={styles.track}>
                <View style={[styles.fill, { width: widthOf(barFraction(t.likes, topicPeak)), backgroundColor: c.accent }]} />
              </View>
              <View style={styles.track}>
                <View style={[styles.fill, { width: widthOf(barFraction(t.dislikes, topicPeak)), backgroundColor: c.danger }]} />
              </View>
            </View>
          ))}

          <Text style={styles.heading}>Pipeline</Text>
          <Text style={styles.text}>
            {data.pipeline.ready} ready · {data.pipeline.unscored} waiting to be scored ·{' '}
            {data.pipeline.unsummarized} waiting to be summarized · {data.pipeline.hidden}{' '}
            hidden · {data.pipeline.total} in total
          </Text>

          <Text style={styles.heading}>Recent runs</Text>
          {data.runs.map((r, i) => (
            // The web's rows have no stable id either; the index keys because a
            // run can be skipped before it starts.
            <View key={i} style={styles.listRow}>
              <View style={styles.labelRow}>
                <Text style={styles.text}>
                  {(r.finished_at ?? r.started_at ?? '').slice(0, 16).replace('T', ' ')}
                </Text>
                <Text style={styles.muted}>{runSecondsLabel(r.seconds)}</Text>
              </View>
              <Text style={styles.muted}>
                {r.skipped
                  ? 'skipped (already running)'
                  : `${r.scored_n} scored, ${r.summarized_n} summarized`}
                {r.errors_n > 0 && <Text style={styles.error}> · {r.errors_n} errors</Text>}
              </Text>
            </View>
          ))}
        </>
      )}
    </ScrollView>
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
    text: { fontSize: font.body, color: c.ink },
    strong: { fontWeight: '700' },
    muted: { fontSize: font.small, color: c.inkMuted },
    ok: { fontSize: font.small, color: c.saved },
    error: { fontSize: font.small, color: c.danger },
    barRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    barLabel: { width: 40, fontSize: font.tiny, color: c.inkMuted },
    barValue: { width: 36, textAlign: 'right', fontSize: font.tiny, color: c.inkBody },
    track: {
      flex: 1,
      height: 8,
      borderRadius: radius.sm,
      backgroundColor: c.surface2,
      overflow: 'hidden',
    },
    fill: { height: '100%', borderRadius: radius.sm },
    chartGroup: { gap: space.xs, marginBottom: space.sm },
    labelRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    rowWrap: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm },
    flex: { flex: 1 },
    rightStack: { alignItems: 'flex-end', gap: space.xs },
    listRow: {
      gap: space.xs,
      paddingVertical: space.sm,
      borderBottomColor: c.hairlineStrong,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    rowMain: { flex: 1, fontSize: font.body, color: c.ink },
    fieldLabel: { fontSize: font.small, fontWeight: '600', color: c.inkSecondary, marginTop: space.sm },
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
    pressed: { opacity: 0.7 },
    disabled: { opacity: 0.5 },
  });
}
