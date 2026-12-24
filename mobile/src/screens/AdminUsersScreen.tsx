import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { AdminUser, AdminUserList } from '@shared/api';

import { asksBeforeRoleChange, canDeleteUser } from '../admin';
import { describeError } from '../errors';
import { useSession } from '../session';
import type { AppColors } from '../theme';
import { font, radius, space, useColors } from '../theme';

/**
 * The user table on the phone — same rows, actions and wording as the web's
 * admin screen.
 *
 * Two rules the server enforces and this mirrors: nobody deletes themselves, so
 * that control is not offered on your own row; and the last admin cannot be
 * demoted or deleted, which the client does *not* guess at — those come back as
 * a 409 with the server's sentence and are shown verbatim.
 */
export function AdminUsersScreen() {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { client, me } = useSession();
  const [data, setData] = useState<AdminUserList | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Shown once and stored nowhere else, exactly like the web screen.
  const [temp, setTemp] = useState<{ username: string; password: string } | null>(null);

  const load = useCallback(() => {
    client
      .adminUsers()
      .then(setData)
      .catch((e: unknown) => setError(describeError(e)));
  }, [client]);
  useEffect(() => void load(), [load]);

  /** One mutation: the response is the fresh table, or the server's reason. */
  async function run(fn: () => Promise<AdminUserList>) {
    setError(null);
    try {
      setData(await fn());
    } catch (e: unknown) {
      setError(describeError(e));
    }
  }

  // The list marks your own row; a caller it does not know about (a machine
  // token has no session user) still must not be offered Delete on itself.
  const meId = data?.me ?? me.id;

  function changeRole(u: AdminUser, role: 'user' | 'admin') {
    if (!asksBeforeRoleChange(u.role, role)) {
      void run(() => client.setUserRole(u.id, role));
      return;
    }
    // A `<select>` commits on the first tap; a phone control that takes admin
    // away asks first, because it removes access immediately.
    Alert.alert('Make them a plain user?', `${u.username} loses every admin area straight away.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Change role', onPress: () => void run(() => client.setUserRole(u.id, role)) },
    ]);
  }

  async function resetPassword(u: AdminUser) {
    setError(null);
    try {
      setTemp(await client.resetUserPassword(u.id));
      load();
    } catch (e: unknown) {
      setError(describeError(e));
    }
  }

  function confirmDelete(u: AdminUser) {
    Alert.alert('Delete user?', `Delete ${u.username}? Their votes and read state go too.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => void run(() => client.deleteUser(u.id)),
      },
    ]);
  }

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {temp && (
        <View style={styles.notice}>
          <Text style={styles.noticeTitle}>Temporary password for {temp.username}:</Text>
          <Text selectable style={styles.tokenValue}>
            {temp.password}
          </Text>
          <Text style={styles.muted}>
            They must change it at next sign-in. It is not shown again.
          </Text>
        </View>
      )}
      {!data ? (
        <Text style={styles.muted}>Loading…</Text>
      ) : (
        data.users.map((u) => {
          const self = u.id === meId;
          return (
            <View key={u.id} style={styles.card}>
              <Text style={styles.text}>
                {u.username}
                {self ? ' — you' : ''}
              </Text>
              <Text style={styles.muted}>
                {u.votes} votes · {u.read_count} read
                {u.last_login_at ? ` · last in ${u.last_login_at.slice(0, 10)}` : ''}
              </Text>
              {u.must_change_password ? (
                <Text style={styles.muted}>must change password at next sign-in</Text>
              ) : null}

              {/* The web has a `<select>`; tapping the word you want is its phone
                  equivalent, and the current role is the lit one. */}
              <View style={styles.row}>
                {(['user', 'admin'] as const).map((role) => (
                  <Pressable
                    key={role}
                    onPress={() => changeRole(u, role)}
                    accessibilityRole="button"
                    accessibilityLabel={`Make ${u.username} ${role}`}
                    style={[styles.seg, u.role === role && styles.segOn]}
                  >
                    <Text style={styles.segLabel}>{role}</Text>
                  </Pressable>
                ))}
              </View>

              <View style={styles.row}>
                <Pressable
                  onPress={() => void resetPassword(u)}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.buttonOutline, pressed && styles.buttonPressed]}
                >
                  <Text style={styles.buttonOutlineLabel}>Reset password</Text>
                </Pressable>
                {canDeleteUser(u.id, meId) && (
                  <Pressable
                    onPress={() => confirmDelete(u)}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.buttonOutlineDanger,
                      pressed && styles.buttonPressed,
                    ]}
                  >
                    <Text style={styles.buttonDangerLabel}>Delete</Text>
                  </Pressable>
                )}
              </View>
            </View>
          );
        })
      )}
    </ScrollView>
  );
}

function makeStyles(c: AppColors) {
  return StyleSheet.create({
    content: { padding: space.lg, gap: space.md, paddingBottom: space.xl * 2 },
    text: { fontSize: font.body, color: c.ink },
    muted: { fontSize: font.small, color: c.inkMuted },
    error: { fontSize: font.small, color: c.danger },
    notice: {
      backgroundColor: c.surface2,
      borderRadius: radius.md,
      padding: space.md,
      gap: space.xs,
    },
    noticeTitle: { fontSize: font.small, fontWeight: '600', color: c.ink },
    tokenValue: {
      fontSize: font.small,
      color: c.ink,
      backgroundColor: c.bg,
      borderRadius: radius.sm,
      padding: space.sm,
    },
    card: {
      gap: space.xs,
      paddingVertical: space.md,
      borderBottomColor: c.hairlineStrong,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    row: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.xs },
    seg: {
      borderRadius: radius.sm,
      paddingHorizontal: space.md,
      paddingVertical: space.xs,
    },
    segOn: { backgroundColor: c.surface2 },
    segLabel: { fontSize: font.small, color: c.ink },
    buttonOutline: {
      borderColor: c.accent,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
    },
    buttonOutlineLabel: { color: c.accent, fontSize: font.small },
    buttonOutlineDanger: {
      borderColor: c.danger,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radius.md,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
    },
    buttonDangerLabel: { color: c.danger, fontSize: font.small },
    buttonPressed: { opacity: 0.7 },
  });
}
