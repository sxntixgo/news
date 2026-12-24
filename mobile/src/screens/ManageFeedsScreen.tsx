import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import type { FolderWithCount, ManagedFeed } from '@shared/api';

import { describeError } from '../errors';
import { groupFeedsByFolder, parseTags, parseThreshold } from '../feeds';
import { useSession } from '../session';
import type { AppColors } from '../theme';
import { font, radius, space, useColors } from '../theme';

/**
 * Adding, pausing, filing and deleting feeds, plus the folders they are filed
 * in — the web Manage-feeds screen on the phone, same sections, order and
 * wording. OPML is deliberately absent: there is no file picker here.
 *
 * Every mutation is admin-only server-side. The lists stay readable for a
 * plain reader — seeing that a feed is failing is not a privilege — but every
 * editing control is hidden, because a button that 403s reads as breakage
 * rather than as a permission.
 */
export function ManageFeedsScreen({ onClose }: { onClose: () => void }) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { client, me } = useSession();
  const isAdmin = me.role === 'admin';

  const [feeds, setFeeds] = useState<ManagedFeed[]>([]);
  const [folders, setFolders] = useState<FolderWithCount[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Feed whose folder picker is open. A `<select>` has no phone equivalent;
  // the folders become a list to tap instead.
  const [folderPickFor, setFolderPickFor] = useState<number | null>(null);

  const load = useCallback(
    () =>
      Promise.all([
        client.manageFeeds().then((r) => setFeeds(r.feeds)),
        client.folders().then((r) => setFolders(r.folders)),
      ]).catch(() => undefined),
    [client],
  );
  useEffect(() => void load(), [load]);

  /** One mutation: show the server's message if it failed, reload either way. */
  async function run(fn: () => Promise<unknown>): Promise<boolean> {
    setError(null);
    let ok = true;
    try {
      await fn();
    } catch (e: unknown) {
      setError(describeError(e));
      ok = false;
    }
    // A call that failed halfway can still have moved the server.
    await load();
    return ok;
  }

  const folderName = (id: number | null) => folders.find((d) => d.id === id)?.name ?? '';
  const groups = useMemo(() => groupFeedsByFolder(feeds, folders), [feeds, folders]);
  const picking = feeds.find((f) => f.id === folderPickFor) ?? null;

  function confirmDeleteFeed(f: ManagedFeed) {
    // Deleting a feed takes its articles with it, and nothing brings them back.
    Alert.alert('Delete feed?', `Delete ${f.title ?? f.url} and its articles?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => void run(() => client.deleteFeed(f.id)),
      },
    ]);
  }

  function confirmDeleteFolder(d: FolderWithCount) {
    Alert.alert('Delete folder?', `Delete the folder ${d.name}? Its feeds stay, just not in a folder.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => void run(() => client.deleteFolder(d.id)),
      },
    ]);
  }

  function commitThreshold(f: ManagedFeed, raw: string) {
    const parsed = parseThreshold(raw);
    if (!parsed.ok) {
      setError('Score threshold must be a number from 0 to 1; blank uses the global one.');
      return;
    }
    void run(() => client.setFeedThreshold(f.id, parsed.value));
  }

  return (
    <View style={styles.container}>
      <View style={styles.bar}>
        <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button">
          <Text style={styles.link}>Done</Text>
        </Pressable>
        <Text style={styles.barTitle}>Feeds</Text>
        {/* keeps the title centred the way the bar would with a right control */}
        <View style={styles.barSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {error ? <Text style={styles.error}>{error}</Text> : null}

        {isAdmin && (
          <AddForm
            placeholder="https://example.com/feed.xml"
            buttonLabel="Add feed"
            autoType="url"
            onSubmit={(url) => run(() => client.addFeed(url))}
          />
        )}

        {/* Folders are the reader's own groups. Each feed is in at most one;
            deleting a folder leaves its feeds, unfiled. */}
        <Text style={styles.heading}>Folders</Text>
        {folders.map((d) => (
          <FolderRow
            key={d.id}
            folder={d}
            isAdmin={isAdmin}
            onRename={(name) => run(() => client.renameFolder(d.id, name))}
            onDelete={() => confirmDeleteFolder(d)}
          />
        ))}
        {folders.length === 0 ? <Text style={styles.muted}>No folders yet.</Text> : null}
        {isAdmin && (
          <AddForm
            placeholder="New folder"
            buttonLabel="Add folder"
            onSubmit={(name) => run(() => client.createFolder(name))}
          />
        )}

        <Text style={styles.heading}>Feeds</Text>
        {groups.map((g) => (
          <View key={g.id ?? 'unfiled'}>
            <Text style={styles.groupHeading}>{g.name === '' ? 'No folder' : g.name}</Text>
            {g.feeds.map((f) => (
              <FeedRow
                key={f.id}
                feed={f}
                isAdmin={isAdmin}
                folderLabel={folderName(f.folder_id)}
                onPickFolder={() => setFolderPickFor(f.id)}
                onTags={(raw) => void run(() => client.setFeedTags(f.id, parseTags(raw)))}
                onThreshold={(raw) => commitThreshold(f, raw)}
                onTogglePaused={() =>
                  void run(() => (f.paused ? client.resumeFeed(f.id) : client.pauseFeed(f.id)))
                }
                onDelete={() => confirmDeleteFeed(f)}
              />
            ))}
          </View>
        ))}
        {feeds.length === 0 ? <Text style={styles.muted}>No feeds yet.</Text> : null}
      </ScrollView>

      <Modal
        visible={picking !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setFolderPickFor(null)}
      >
        {picking && (
          <View style={styles.container}>
            <View style={styles.bar}>
              <Pressable onPress={() => setFolderPickFor(null)} hitSlop={10} accessibilityRole="button">
                <Text style={styles.link}>Cancel</Text>
              </Pressable>
              <Text style={styles.barTitle}>Folder for {picking.title ?? picking.url}</Text>
              <View style={styles.barSpacer} />
            </View>
            <ScrollView contentContainerStyle={styles.content}>
              {[{ id: null as number | null, name: 'No folder' }, ...folders].map((d) => (
                <Pressable
                  key={d.id ?? 'none'}
                  accessibilityRole="button"
                  onPress={() => {
                    setFolderPickFor(null);
                    void run(() => client.setFeedFolder(picking.id, d.id));
                  }}
                  style={({ pressed }) => [styles.listRow, pressed && styles.buttonPressed]}
                >
                  <Text style={styles.rowMain}>{d.name}</Text>
                  {picking.folder_id === d.id ? <Text style={styles.muted}>✓</Text> : null}
                </Pressable>
              ))}
            </ScrollView>
          </View>
        )}
      </Modal>
    </View>
  );
}

/** One text field and a submit button, cleared only after the server accepted. */
function AddForm({
  placeholder,
  buttonLabel,
  autoType,
  onSubmit,
}: {
  placeholder: string;
  buttonLabel: string;
  autoType?: 'url';
  onSubmit: (value: string) => Promise<boolean>;
}) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const [text, setText] = useState('');

  async function submit() {
    const value = text.trim();
    if (!value) return;
    if (await onSubmit(value)) setText('');
  }

  return (
    <View style={styles.row}>
      <TextInput
        value={text}
        onChangeText={setText}
        placeholder={placeholder}
        placeholderTextColor={c.inkMuted}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType={autoType === 'url' ? 'url' : 'default'}
        style={[styles.input, styles.flex]}
      />
      <Pressable
        onPress={() => void submit()}
        disabled={!text.trim()}
        accessibilityRole="button"
        style={({ pressed }) => [
          styles.button,
          (!text.trim() || pressed) && styles.buttonPressed,
        ]}
      >
        <Text style={styles.buttonLabel}>{buttonLabel}</Text>
      </Pressable>
    </View>
  );
}

/** One folder: an inline-editable name (no Alert.prompt — iOS-only), count, delete. */
function FolderRow({
  folder,
  isAdmin,
  onRename,
  onDelete,
}: {
  folder: FolderWithCount;
  isAdmin: boolean;
  onRename: (name: string) => Promise<boolean>;
  onDelete: () => void;
}) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const [text, setText] = useState(folder.name);

  async function commit() {
    const name = text.trim();
    if (!name || name === folder.name) {
      setText(folder.name); // the draft was nothing to save — snap back
      return;
    }
    if (!(await onRename(name))) setText(folder.name);
  }

  return (
    <View style={styles.listRow}>
      {isAdmin ? (
        <TextInput
          value={text}
          onChangeText={setText}
          accessibilityLabel={`Folder name: ${folder.name}`}
          onBlur={() => void commit()}
          onSubmitEditing={() => void commit()}
          style={[styles.input, styles.flex]}
        />
      ) : (
        <Text style={styles.rowMain}>{folder.name}</Text>
      )}
      <Text style={styles.muted}>
        {folder.feeds} feed{folder.feeds === 1 ? '' : 's'}
      </Text>
      {isAdmin && (
        <Pressable
          onPress={onDelete}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`Delete folder ${folder.name}`}
          style={({ pressed }) => [styles.buttonOutlineDanger, pressed && styles.buttonPressed]}
        >
          <Text style={styles.buttonDangerLabel}>Delete</Text>
        </Pressable>
      )}
    </View>
  );
}

/** One feed: what it is, how it is failing, and the per-feed controls. */
function FeedRow({
  feed,
  isAdmin,
  folderLabel,
  onPickFolder,
  onTags,
  onThreshold,
  onTogglePaused,
  onDelete,
}: {
  feed: ManagedFeed;
  isAdmin: boolean;
  folderLabel: string;
  onPickFolder: () => void;
  onTags: (raw: string) => void;
  onThreshold: (raw: string) => void;
  onTogglePaused: () => void;
  onDelete: () => void;
}) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  // Drafts live here until blur commits them, as the web inputs commit on blur.
  const [tags, setTags] = useState(feed.tags.join(', '));
  const [threshold, setThreshold] = useState(
    feed.score_threshold === null ? '' : String(feed.score_threshold),
  );

  return (
    <View style={styles.card}>
      <Text style={styles.text}>{feed.title ?? feed.url}</Text>
      <Text style={styles.muted}>{feed.url}</Text>
      {feed.paused ? <Text style={styles.muted}>Paused</Text> : null}
      {/* The reason a 43-day outage went unnoticed was that nothing showed this. */}
      {feed.last_error ? (
        <Text style={styles.feedError}>
          {feed.consecutive_failures}× — {feed.last_error}
        </Text>
      ) : null}

      {isAdmin ? (
        <>
          <View style={styles.row}>
            <Pressable
              onPress={onPickFolder}
              accessibilityRole="button"
              accessibilityLabel={`Folder for ${feed.title ?? feed.url}`}
              style={({ pressed }) => [styles.buttonOutline, styles.flex, pressed && styles.buttonPressed]}
            >
              <Text style={styles.buttonOutlineLabel}>
                {folderLabel === '' ? 'No folder' : folderLabel}
              </Text>
            </Pressable>
            <Pressable
              onPress={onTogglePaused}
              accessibilityRole="button"
              style={({ pressed }) => [styles.buttonOutline, pressed && styles.buttonPressed]}
            >
              <Text style={styles.buttonOutlineLabel}>{feed.paused ? 'Resume' : 'Pause'}</Text>
            </Pressable>
            <Pressable
              onPress={onDelete}
              accessibilityRole="button"
              style={({ pressed }) => [styles.buttonOutlineDanger, pressed && styles.buttonPressed]}
            >
              <Text style={styles.buttonDangerLabel}>Delete</Text>
            </Pressable>
          </View>
          <TextInput
            value={tags}
            onChangeText={setTags}
            placeholder="tags"
            placeholderTextColor={c.inkMuted}
            autoCapitalize="none"
            autoCorrect={false}
            onBlur={() => onTags(tags)}
            style={styles.input}
          />
          <TextInput
            value={threshold}
            onChangeText={setThreshold}
            placeholder="default"
            placeholderTextColor={c.inkMuted}
            keyboardType="decimal-pad"
            onBlur={() => onThreshold(threshold)}
            style={styles.input}
          />
        </>
      ) : (
        <>
          {folderLabel !== '' ? <Text style={styles.muted}>{folderLabel}</Text> : null}
          {feed.tags.length > 0 ? <Text style={styles.muted}>{feed.tags.join(', ')}</Text> : null}
        </>
      )}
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
    groupHeading: {
      fontSize: font.small,
      fontWeight: '600',
      color: c.inkSecondary,
      marginTop: space.md,
    },
    text: { fontSize: font.body, color: c.ink },
    muted: { fontSize: font.small, color: c.inkMuted },
    error: { fontSize: font.small, color: c.danger, marginBottom: space.sm },
    feedError: { fontSize: font.small, color: c.danger },
    row: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginVertical: space.sm },
    flex: { flex: 1 },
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
    buttonOutlineLabel: { color: c.accent, fontSize: font.small },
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
    card: {
      gap: space.xs,
      paddingVertical: space.md,
      borderBottomColor: c.hairlineStrong,
      borderBottomWidth: StyleSheet.hairlineWidth,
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
  });
}
