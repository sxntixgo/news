import { useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { FolderWithCount, ManagedFeed } from '@shared/api';

import { plural } from '../../article';
import { Button, Card, confirm, Empty, ErrorText, Field, IconButton, LinkRow, Loading, Note, PageHead, Panel, showMenu, useDs, useToast } from '../../ds';
import { describeError } from '../../errors';
import { groupFeedsByFolder, parseTags, parseThreshold } from '../../feeds';
import { useLoad } from '../../hooks/useLoad';
import { useSession } from '../../session';

const nameOf = (f: ManagedFeed) => f.title ?? f.url;

/**
 * Feeds and their folders. Changing anything is for admins, on the server too; everyone can read the
 * page, because seeing that a feed fails is not a privilege. Import and export stay on the web.
 */
export function Feeds({ onChanged }: { onChanged: () => void }) {
  const { colors, type } = useDs();
  const { client, me } = useSession();
  const admin = me.role === 'admin';
  const toast = useToast();
  const { data, error, reload } = useLoad(async () => {
    const [f, d] = await Promise.all([client.manageFeeds(), client.folders()]);
    return { feeds: f.feeds, folders: d.folders };
  });
  const [url, setUrl] = useState('');
  const [folder, setFolder] = useState('');
  const [editing, setEditing] = useState<ManagedFeed | null>(null);

  /** One change. A call that failed halfway can still have moved the server, so it loads again either way. */
  const run = async (fn: () => Promise<unknown>, done: string): Promise<boolean> => {
    let ok = true;
    try { await fn(); toast(done); } catch (e: unknown) { ok = false; toast(describeError(e), 'error'); }
    await reload();
    onChanged();
    return ok;
  };

  if (!data) {
    return error
      ? <Note tone="error" title="Could not load the feeds." action={<Button onPress={() => void reload()}>Try again</Button>}>{error}</Note>
      : <Card><Loading rows={5} height={36} /></Card>;
  }

  const more = (f: ManagedFeed) => showMenu(nameOf(f), [
    { text: 'Edit feed', onPress: () => setEditing(f) },
    f.paused
      ? { text: 'Resume feed', onPress: () => void run(() => client.resumeFeed(f.id), `Resumed ${nameOf(f)}.`) }
      : { text: 'Pause feed', onPress: () => void run(() => client.pauseFeed(f.id), `Paused ${nameOf(f)}.`) },
    {
      text: 'Delete feed', destructive: true,
      onPress: () => confirm(`Delete ${nameOf(f)}?`, "Its articles go too. This can't be undone.", 'Delete feed', () => void run(() => client.deleteFeed(f.id), `Deleted ${nameOf(f)}.`)),
    },
  ]);
  const removeFolder = (d: FolderWithCount) => confirm(`Delete the folder ${d.name}?`, 'Its feeds stay, just not in a folder.', 'Delete folder', () => void run(() => client.deleteFolder(d.id), `Deleted ${d.name}.`));

  return (
    <>
      {admin && (
        <Panel title="Add a feed">
          <Field ariaLabel="Feed address" placeholder="https://example.com/feed.xml" keyboardType="url" autoCapitalize="none" autoCorrect={false} value={url} onChangeText={setUrl} style={styles.space} />
          <Button variant="primary" icon="plus" disabled={!url.trim()} style={styles.space}
                  onPress={() => void run(() => client.addFeed(url.trim()), 'Added the feed.').then((ok) => { if (ok) setUrl(''); })}>Add feed</Button>
        </Panel>
      )}
      {data.feeds.length === 0 && <Card><Empty icon="feeds" title="No feeds yet">{admin ? 'Add the address of one above.' : 'An admin can add them.'}</Empty></Card>}
      {groupFeedsByFolder(data.feeds, data.folders).map((g) => g.feeds.length > 0 && (
        <Panel key={g.id ?? 'none'} title={g.name || 'No folder'}>
          {g.feeds.map((f, i) => (
            <View key={f.id} style={[styles.feed, i > 0 && { borderTopColor: colors.line, borderTopWidth: StyleSheet.hairlineWidth }]}>
              <View style={styles.grow}>
                <Text style={[type.titleItem, { color: colors.text }]}>{nameOf(f)}</Text>
                <Text numberOfLines={1} style={[type.phoneSmall, { color: colors.textMuted }]}>{f.url}</Text>
                <Facts feed={f} />
                {f.last_error && <ErrorText>{`Failed ${plural(f.consecutive_failures, 'time')}: ${f.last_error}`}</ErrorText>}
              </View>
              {admin && <IconButton icon="more" label={`${nameOf(f)}, more`} onPress={() => more(f)} />}
            </View>
          ))}
        </Panel>
      ))}
      <Panel title="Folders">
        {data.folders.length === 0 && <Text style={[type.phoneSmall, { color: colors.textMuted }]}>Folders group feeds in the menu.</Text>}
        {data.folders.map((d) => (admin
          ? <FolderLine key={`${d.id}:${d.name}`} folder={d} onRename={(name) => run(() => client.renameFolder(d.id, name), 'Renamed the folder.')} onDelete={() => removeFolder(d)} />
          : <Text key={d.id} style={[type.phoneBody, styles.space, { color: colors.text }]}>{`${d.name}, ${plural(d.feeds, 'feed')}`}</Text>))}
        {admin && (
          <>
            <Field label="New folder" value={folder} onChangeText={setFolder} style={styles.space} />
            <Button icon="plus" disabled={!folder.trim()} style={styles.space}
                    onPress={() => void run(() => client.createFolder(folder.trim()), 'Added the folder.').then((ok) => { if (ok) setFolder(''); })}>Add folder</Button>
          </>
        )}
      </Panel>
      <Modal visible={!!editing} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setEditing(null)} supportedOrientations={['portrait', 'portrait-upside-down', 'landscape']}>
        {editing && <EditFeed feed={editing} folders={data.folders} onClose={() => setEditing(null)} onSaved={() => { toast(`Saved ${nameOf(editing)}.`); setEditing(null); void reload(); onChanged(); }} />}
      </Modal>
    </>
  );
}

function Facts({ feed: f }: { feed: ManagedFeed }) {
  const { colors, type } = useDs();
  const facts = [f.paused && 'Paused', f.tags.length > 0 && `Tagged ${f.tags.join(', ')}`, f.score_threshold !== null && `Limit ${f.score_threshold}`].filter(Boolean).join('. ');
  return facts ? <Text style={[type.phoneSmall, { color: colors.text }]}>{facts}</Text> : null;
}

function FolderLine({ folder, onRename, onDelete }: { folder: FolderWithCount; onRename: (name: string) => Promise<boolean>; onDelete: () => void }) {
  const [name, setName] = useState(folder.name);
  const save = async () => {
    const next = name.trim();
    if (!next || next === folder.name || !(await onRename(next))) setName(folder.name);
  };
  return (
    <View style={styles.folder}>
      <Field ariaLabel={`Name of folder ${folder.name}`} hint={plural(folder.feeds, 'feed')} value={name} onChangeText={setName} onBlur={() => void save()} style={styles.grow} />
      <IconButton icon="trash" label={`Delete folder ${folder.name}`} onPress={onDelete} />
    </View>
  );
}

/** Folder, tags and limit of one feed, in a sheet. */
function EditFeed({ feed, folders, onSaved, onClose }: { feed: ManagedFeed; folders: FolderWithCount[]; onSaved: () => void; onClose: () => void }) {
  const { colors } = useDs();
  const { client } = useSession();
  const [folder, setFolder] = useState(feed.folder_id);
  const [tags, setTags] = useState(feed.tags.join(', '));
  const [limit, setLimit] = useState(feed.score_threshold === null ? '' : String(feed.score_threshold));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const parsed = parseThreshold(limit);
    if (!parsed.ok) { setError('Use a number from 0 to 1, or leave it blank.'); return; }
    setError(null);
    setBusy(true);
    try {
      // Each one has its own endpoint; only what changed is sent.
      if (folder !== feed.folder_id) await client.setFeedFolder(feed.id, folder);
      if (tags !== feed.tags.join(', ')) await client.setFeedTags(feed.id, parseTags(tags));
      if (parsed.value !== feed.score_threshold) await client.setFeedThreshold(feed.id, parsed.value);
      onSaved();
    } catch (e: unknown) {
      setError(describeError(e));
      setBusy(false);
    }
  };
  const pick = () => showMenu('Folder', [{ text: 'No folder', onPress: () => setFolder(null) }, ...folders.map((d) => ({ text: d.name, onPress: () => setFolder(d.id) }))]);

  return (
    <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" style={{ backgroundColor: colors.ground }} contentContainerStyle={styles.sheet}>
      <PageHead title="Edit feed" note={nameOf(feed)}>
        <Button variant="quiet" onPress={onClose}>Cancel</Button>
        <Button variant="primary" disabled={busy} onPress={() => void save()} label="Save feed">Save</Button>
      </PageHead>
      <Card style={styles.form}>
        <LinkRow first label="Folder" value={folders.find((d) => d.id === folder)?.name ?? 'No folder'} onPress={pick} />
        <Field label="Tags" placeholder="tech, local" autoCapitalize="none" autoCorrect={false} value={tags} onChangeText={setTags} />
        <Field label="Score limit" placeholder="Same as every feed" keyboardType="decimal-pad" hint="From 0 to 1. Articles under it are hidden." error={error} value={limit} onChangeText={setLimit} />
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  space: { marginTop: 12 },
  feed: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
  folder: { flexDirection: 'row', gap: 6, marginTop: 12 },
  sheet: { padding: 16, gap: 14 },
  form: { gap: 16, paddingBottom: 20 },
});
