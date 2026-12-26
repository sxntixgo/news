import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { ActivityEvent, ActivityPage } from '@shared/api';

import { ACTIVITY_KINDS, dayLabel, dayOf, describe, timeOf, whereOf, whoOf } from '../../daylight/activity.js';
import { Button, Note, Panel, Row, showMenu, useDs } from '../../ds';
import { describeError } from '../../errors';
import { useLoad } from '../../hooks/useLoad';
import { useSession } from '../../session';

const PAGE = 50;

/** One event: when, what, who, from where — the words are the web screen's own (daylight/activity.js). */
function EventRow({ event, first }: { event: ActivityEvent; first: boolean }) {
  const { colors, radius, type } = useDs();
  const { what, more, failed } = describe(event);
  const where = whereOf(event);
  return (
    <View style={[styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }]}>
      <Text style={[type.phoneSmall, styles.time, { color: colors.textMuted }]}>{timeOf(event)}</Text>
      <View style={styles.grow}>
        <Text style={[type.phoneBody, { color: colors.text, fontWeight: '600' }]}>{what}</Text>
        <Text style={[type.phoneSmall, { color: colors.textMuted }]}>{[whoOf(event), more].filter(Boolean).join(' · ')}</Text>
        {!!where && <Text style={[type.phoneSmall, { color: colors.textMuted }]}>{where}</Text>}
      </View>
      {failed && <Text style={[type.micro, styles.tag, { color: colors.error, backgroundColor: colors.errorSoft, borderRadius: radius.tag }]}>Failed</Text>}
    </View>
  );
}

/** Settings, Activity: who signed in, from where, and what changed. The web's screen, drawn for the phone. */
export function Activity() {
  const { colors, type } = useDs();
  const { client } = useSession();
  const [kind, setKind] = useState('all');
  const [person, setPerson] = useState('');
  const [page, setPage] = useState<ActivityPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [olderError, setOlderError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0); // a later filter wins over an earlier answer
  const { data: people } = useLoad(async () => (await client.accounts()).accounts.map((a) => ({ id: a.id, name: a.login })));

  const fetchPage = useCallback((offset: number, until?: string) => client.activity({
    user: person || undefined, types: ACTIVITY_KINDS.find((k) => k.id === kind)!.types, until, limit: PAGE, offset,
  }), [client, kind, person]);

  const reload = useCallback(async () => {
    const mine = ++asked.current;
    setPage(null); setError(null); setOlderError(null);
    try {
      const first = await fetchPage(0);
      if (mine === asked.current) setPage(first);
    } catch (e: unknown) {
      if (mine === asked.current) setError(describeError(e));
    }
  }, [fetchPage]);
  useEffect(() => { void reload(); }, [reload]);

  const older = async () => {
    if (!page || busy) return;
    const mine = asked.current;
    setBusy(true); setOlderError(null);
    try {
      const next = await fetchPage(page.events.length, page.until);
      if (mine === asked.current) setPage({ ...page, events: page.events.concat(next.events), more: next.more });
    } catch (e: unknown) {
      if (mine === asked.current) setOlderError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const kindLabel = ACTIVITY_KINDS.find((k) => k.id === kind)!.label;
  const personLabel = people?.find((p) => p.id === person)?.name ?? 'Everyone';
  const days: { label: string; events: ActivityEvent[] }[] = [];
  for (const e of page?.events ?? []) {
    if (days.length === 0 || dayOf(days[days.length - 1].events[0].time) !== dayOf(e.time)) days.push({ label: dayLabel(e.time), events: [] });
    days[days.length - 1].events.push(e);
  }

  return (
    <>
      <Panel title="Show">
        <Row first label="What" hint={kindLabel}>
          <Button label={`What to show: ${kindLabel}`} onPress={() => showMenu('What to show', ACTIVITY_KINDS.map((k) => ({ text: k.label, onPress: () => setKind(k.id) })))}>Change</Button>
        </Row>
        {!!people?.length && (
          <Row label="Whose" hint={personLabel}>
            <Button label={`Whose activity: ${personLabel}`} onPress={() => showMenu('Whose activity', [{ text: 'Everyone', onPress: () => setPerson('') }, ...people.map((p) => ({ text: p.name, onPress: () => setPerson(p.id) }))])}>Change</Button>
          </Row>
        )}
      </Panel>
      <Panel title="Activity" sub="Sign-ins, sessions and every change, newest first. Kept for 180 days." loading={!page} error={error} onRetry={() => void reload()}>
        {page && page.events.length === 0 && (
          <Text style={[type.phoneSmall, { color: colors.textMuted }]}>{kind === 'all' && !person ? 'Nothing yet.' : 'Nothing matches.'}</Text>
        )}
        {days.map((d) => (
          <View key={d.label + d.events[0].time} style={styles.day}>
            <Text accessibilityRole="header" style={[type.phoneLabel, { color: colors.text }]}>{d.label}</Text>
            {d.events.map((e, i) => <EventRow key={`${e.time}-${i}`} event={e} first={i === 0} />)}
          </View>
        ))}
        {olderError && <Note tone="error">{olderError}</Note>}
        {page?.more && <Button disabled={busy} onPress={() => void older()}>Show older</Button>}
      </Panel>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 10 },
  time: { width: 52, paddingTop: 2 },
  grow: { flex: 1, gap: 2 },
  tag: { paddingHorizontal: 9, paddingVertical: 4, overflow: 'hidden' },
  day: { gap: 2 },
});
