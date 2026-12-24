import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import type { Preferences, Topic, TokenSummary } from '@shared/api';

import { describeError } from '../errors';
import { nextStance, sortTokens, tokenUsageLabel } from '../profile';
import { useSession } from '../session';
import type { AppColors } from '../theme';
import { font, radius, space, useColors } from '../theme';

/**
 * The reader's own account on the phone: profile text, topics, devices and
 * password — the same four sections as the web Profile screen, in its order
 * and wording. Everything is scoped to the caller server-side; this screen
 * never passes a user id.
 */
export function ProfileScreen({ onClose }: { onClose: () => void }) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { me } = useSession();
  return (
    <View style={styles.container}>
      <View style={styles.bar}>
        <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button">
          <Text style={styles.link}>Done</Text>
        </Pressable>
        <Text style={styles.barTitle}>{me.username}</Text>
        {/* keeps the username centred the way the bar would with a right control */}
        <View style={styles.barSpacer} />
      </View>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.heading}>What you like</Text>
        <PreferenceProfile />

        <Text style={styles.heading}>Topics</Text>
        <TopicStances />

        <Text style={styles.heading}>Devices</Text>
        <Tokens />

        <Text style={styles.heading}>Password</Text>
        <ChangePassword />
      </ScrollView>
    </View>
  );
}

function PreferenceProfile() {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { client } = useSession();
  const [data, setData] = useState<Preferences | null>(null);
  const [text, setText] = useState('');
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    client
      .preferences()
      .then((p) => {
        if (!alive) return;
        setData(p);
        setText(p.profile_text);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client]);

  if (!data) return <Text style={styles.muted}>Loading…</Text>;

  const boosted = Object.entries(data.stances).filter(([, v]) => v === 'more');
  const hidden = Object.entries(data.stances).filter(([, v]) => v === 'hide');

  return (
    <>
      {/* The evidence first, as on the web: prose alone reads as vague. */}
      <Text style={styles.muted}>
        Built from {data.liked} article{data.liked === 1 ? '' : 's'} you liked and{' '}
        {data.disliked} you disliked
        {boosted.length + hidden.length > 0 ? ', plus the topics you chose' : ''}.
      </Text>
      {boosted.length + hidden.length > 0 && (
        <View style={styles.chipRow}>
          {boosted.map(([t]) => (
            <Text key={t} style={styles.chip}>▲ {t}</Text>
          ))}
          {hidden.map(([t]) => (
            <Text key={t} style={styles.chip}>▼ {t}</Text>
          ))}
        </View>
      )}
      <TextInput
        value={text}
        onChangeText={(v) => {
          setText(v);
          setSaved(false);
          setError(null);
        }}
        multiline
        textAlignVertical="top"
        style={styles.textarea}
      />
      <View style={styles.row}>
        <Pressable
          onPress={async () => {
            try {
              await client.savePreferences(text);
              setSaved(true);
              setError(null);
            } catch (e: unknown) {
              setSaved(false);
              setError(describeError(e));
            }
          }}
          accessibilityRole="button"
          style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
        >
          <Text style={styles.buttonLabel}>Save</Text>
        </Pressable>
        {/* Starts a server-side rebuild; the new text arrives on the next open,
            exactly as on the web — there is nothing to wait for here. */}
        <Pressable
          onPress={() => void client.regeneratePreferences().catch(() => undefined)}
          accessibilityRole="button"
          style={({ pressed }) => [styles.buttonOutline, pressed && styles.buttonPressed]}
        >
          <Text style={styles.buttonOutlineLabel}>Regenerate</Text>
        </Pressable>
        {saved ? <Text style={styles.ok}>Saved.</Text> : null}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </>
  );
}

function TopicStances() {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { client } = useSession();
  const [topics, setTopics] = useState<Topic[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    client
      .topics()
      .then((t) => alive && setTopics(t.topics))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client]);

  async function set(topic: string, stance: 'more' | 'hide' | null) {
    try {
      await client.setStance(topic, stance);
      // Only after the server agrees — a row lit up on a failed call is a lie.
      setTopics((prev) => prev.map((t) => (t.topic === topic ? { ...t, stance } : t)));
      setError(null);
    } catch (e: unknown) {
      setError(describeError(e));
    }
  }

  return (
    <>
      {topics.slice(0, 25).map((t) => (
        <View key={t.topic} style={styles.listRow}>
          <Text style={styles.rowMain}>{t.topic}</Text>
          <Text style={styles.muted}>{t.articles}</Text>
          <Pressable
            onPress={() => void set(t.topic, nextStance(t.stance, 'more'))}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`More of ${t.topic}`}
            style={[styles.stance, t.stance === 'more' && styles.stanceOn]}
          >
            <Text style={styles.stanceLabel}>▲</Text>
          </Pressable>
          <Pressable
            onPress={() => void set(t.topic, nextStance(t.stance, 'hide'))}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Hide ${t.topic}`}
            style={[styles.stance, t.stance === 'hide' && styles.stanceOn]}
          >
            <Text style={styles.stanceLabel}>▼</Text>
          </Pressable>
          <Pressable
            onPress={() => void set(t.topic, null)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Neutral on ${t.topic}`}
            style={styles.stance}
          >
            <Text style={styles.stanceLabel}>✕</Text>
          </Pressable>
        </View>
      ))}
      {topics.length === 0 ? <Text style={styles.muted}>No topics yet.</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </>
  );
}

function Tokens() {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { client } = useSession();
  const [tokens, setTokens] = useState<TokenSummary[]>([]);
  const [fresh, setFresh] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    client
      .tokens()
      .then((t) => setTokens(t.tokens))
      .catch(() => undefined);
  }, [client]);
  useEffect(() => void load(), [load]);

  async function create() {
    const trimmed = name.trim();
    if (!trimmed) return;
    try {
      const made = await client.createToken(trimmed);
      // The only time this value will ever be visible again.
      setFresh(made.token);
      setName('');
      setError(null);
      load();
    } catch (e: unknown) {
      setError(describeError(e));
    }
  }

  function confirmRevoke(t: TokenSummary) {
    Alert.alert('Revoke token?', `${t.name} will stop working immediately.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Revoke',
        style: 'destructive',
        onPress: () => {
          void client
            .revokeToken(t.id)
            .then(load)
            .catch((e: unknown) => setError(describeError(e)));
        },
      },
    ]);
  }

  return (
    <>
      {/* On the web this sentence points at a cookie; here it has to say why
          the reader's own session is not in the list below. */}
      <Text style={styles.muted}>
        For apps that are not this one. This app signs in with your session, not
        a token, so revoking everything here never signs you out.
      </Text>
      {fresh && (
        <View style={styles.newToken}>
          <Text style={styles.newTokenHint}>Copy this now — it is not shown again.</Text>
          <Text selectable style={styles.tokenValue}>{fresh}</Text>
          <View style={styles.row}>
            <Pressable
              onPress={() => void Share.share({ message: fresh }).catch(() => undefined)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.buttonOutline, pressed && styles.buttonPressed]}
            >
              <Text style={styles.buttonOutlineLabel}>Copy</Text>
            </Pressable>
            <Pressable onPress={() => setFresh(null)} hitSlop={8} accessibilityRole="button">
              <Text style={styles.link}>Hide</Text>
            </Pressable>
          </View>
        </View>
      )}
      {sortTokens(tokens).map((t) => (
        <View key={t.id} style={styles.listRow}>
          <View style={styles.rowMain}>
            <Text style={styles.text}>{t.name}</Text>
            <Text style={styles.muted}>{tokenUsageLabel(t)}</Text>
          </View>
          <Pressable
            onPress={() => confirmRevoke(t)}
            hitSlop={8}
            accessibilityRole="button"
            style={({ pressed }) => [styles.buttonOutlineDanger, pressed && styles.buttonPressed]}
          >
            <Text style={styles.buttonDangerLabel}>Revoke</Text>
          </Pressable>
        </View>
      ))}
      {tokens.length === 0 ? <Text style={styles.muted}>No devices yet.</Text> : null}
      <View style={styles.row}>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="Device name, e.g. iPhone"
          placeholderTextColor={c.inkMuted}
          maxLength={60}
          style={[styles.input, styles.flex]}
        />
        <Pressable
          onPress={() => void create()}
          disabled={!name.trim()}
          accessibilityRole="button"
          style={({ pressed }) => [
            styles.button,
            (!name.trim() || pressed) && styles.buttonPressed,
          ]}
        >
          <Text style={styles.buttonLabel}>Create token</Text>
        </Pressable>
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </>
  );
}

function ChangePassword() {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { client } = useSession();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  async function submit() {
    setMsg(null);
    try {
      await client.changePassword(current, next, confirm);
      setOk(true);
      setCurrent('');
      setNext('');
      setConfirm('');
    } catch (e: unknown) {
      // Whatever the server says — including "this account signs in with SSO".
      setOk(false);
      setMsg(describeError(e));
    }
  }

  return (
    <View style={styles.form}>
      <TextInput
        value={current}
        onChangeText={(v) => { setCurrent(v); setOk(false); }}
        secureTextEntry
        autoComplete="current-password"
        textContentType="password"
        placeholder="Current password"
        placeholderTextColor={c.inkMuted}
        style={styles.input}
      />
      <TextInput
        value={next}
        onChangeText={(v) => { setNext(v); setOk(false); }}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        placeholder="New password"
        placeholderTextColor={c.inkMuted}
        style={styles.input}
      />
      <TextInput
        value={confirm}
        onChangeText={(v) => { setConfirm(v); setOk(false); }}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        placeholder="Confirm new password"
        placeholderTextColor={c.inkMuted}
        style={styles.input}
      />
      {msg ? <Text style={styles.error}>{msg}</Text> : null}
      {ok ? <Text style={styles.ok}>Password changed.</Text> : null}
      <Pressable
        onPress={() => void submit()}
        accessibilityRole="button"
        style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
      >
        <Text style={styles.buttonLabel}>Change password</Text>
      </Pressable>
    </View>
  );
}

function makeStyles(c: AppColors) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: c.bg },
    bar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      borderBottomColor: c.hairlineStrong,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    barTitle: { fontSize: font.title, fontWeight: '600', color: c.ink },
    // Same width as the "Done" side so the title stays centred.
    barSpacer: { minWidth: 44 },
    link: { color: c.accent, fontSize: font.body },
    content: { padding: space.lg, gap: space.xs, paddingBottom: space.xl * 2 },
    heading: {
      fontSize: font.title,
      fontWeight: '700',
      color: c.ink,
      marginTop: space.xl,
      marginBottom: space.sm,
    },
    text: { fontSize: font.body, color: c.ink },
    muted: { fontSize: font.small, color: c.inkMuted },
    ok: { fontSize: font.small, color: c.saved },
    error: { fontSize: font.small, color: c.danger, marginTop: space.xs },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginVertical: space.sm },
    chip: {
      fontSize: font.tiny,
      color: c.ink,
      backgroundColor: c.surface2,
      borderRadius: radius.pill,
      paddingHorizontal: space.sm,
      paddingVertical: space.xs,
      overflow: 'hidden',
    },
    textarea: {
      borderColor: c.hairlineStrong,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius.md,
      padding: space.md,
      fontSize: font.body,
      color: c.ink,
      backgroundColor: c.surface,
      minHeight: 160,
      marginTop: space.sm,
    },
    row: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginVertical: space.sm },
    flex: { flex: 1 },
    button: {
      backgroundColor: c.accent,
      borderRadius: radius.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      marginTop: space.xs,
    },
    buttonLabel: { color: c.bg, fontSize: font.body, fontWeight: '600' },
    buttonOutline: {
      borderColor: c.accent,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.md,
      marginTop: space.xs,
    },
    buttonOutlineLabel: { color: c.accent, fontSize: font.body },
    buttonOutlineDanger: {
      borderColor: c.danger,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
    },
    buttonDangerLabel: { color: c.danger, fontSize: font.small },
    buttonPressed: { opacity: 0.7 },
    listRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      paddingVertical: space.sm,
      borderBottomColor: c.hairlineStrong,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    rowMain: { flex: 1, fontSize: font.body, color: c.ink },
    stance: {
      borderRadius: radius.sm,
      paddingHorizontal: space.sm,
      paddingVertical: space.xs,
    },
    stanceOn: { backgroundColor: c.surface2 },
    stanceLabel: { fontSize: font.small, color: c.ink },
    newToken: {
      backgroundColor: c.surface2,
      borderRadius: radius.md,
      padding: space.md,
      marginVertical: space.sm,
    },
    newTokenHint: { fontSize: font.small, fontWeight: '600', color: c.ink },
    tokenValue: {
      fontSize: font.small,
      color: c.ink,
      backgroundColor: c.bg,
      borderRadius: radius.sm,
      padding: space.sm,
      marginVertical: space.sm,
    },
    input: {
      borderColor: c.hairlineStrong,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius.md,
      padding: space.md,
      fontSize: font.body,
      color: c.ink,
      backgroundColor: c.surface,
    },
    form: { gap: space.sm, marginTop: space.xs },
  });
}
