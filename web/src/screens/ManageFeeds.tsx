import { useState } from 'react';
import type { FolderWithCount, ManagedFeed } from '@shared/api';
import { api } from '../api/client';
import { Panel } from '../components/Panel';
import { useToast } from '../components/Toast';
import { ConfirmDialog, ErrorText, Icon, Loading, Menu, MenuItem, Note, Overlay } from '../daylight/ui';
import { downloadBlob } from '../download';
import { useLoad } from '../useLoad';

const nameOf = (f: ManagedFeed) => f.title ?? f.url;
const count = (n: number) => `${n} ${n === 1 ? 'feed' : 'feeds'}`;

/**
 * Feeds, the folders they are in, and OPML. Changing anything is for admins, on the server too;
 * everyone can read the page, because seeing that a feed fails is not a privilege.
 */
export function ManageFeeds({ isAdmin, onChanged }: { isAdmin: boolean; onChanged: () => void }) {
  const toast = useToast();
  const { data, failed, reload } = useLoad(async () => {
    const [f, d] = await Promise.all([api.manageFeeds(), api.folders()]);
    return { feeds: f.feeds, folders: d.folders };
  });
  const [url, setUrl] = useState('');
  const [folder, setFolder] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<ManagedFeed | null>(null);
  const [asking, setAsking] = useState<{ feed: ManagedFeed } | { folder: FolderWithCount } | null>(null);

  async function run(fn: () => Promise<unknown>, done?: string) {
    setError(null);
    setBusy(true);
    try {
      await fn();
      if (done) toast(done);
      await reload();
      onChanged();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
      setAsking(null);
    }
  }

  if (failed && !data) return <Note tone="err" action={<button type="button" className="dl-btn" onClick={() => void reload()}>Try again</button>}>Could not load the feeds.</Note>;
  if (!data) return <div className="dl-card"><Loading rows={4} height={56} /></div>;
  const folderName = (id: number | null) => data.folders.find((d) => d.id === id)?.name;

  return (
    <>
      {error && !editing && <Note tone="err" role="alert">{error}</Note>}
      <div className="feedcols">
        <div className="dl-stack">
          {isAdmin && (
            <form className="dl-card addfeed" onSubmit={(e) => {
              e.preventDefault();
              void run(() => api.addFeed(url.trim()), 'Added the feed.').then((ok) => ok && setUrl(''));
            }}>
              <label className="dl-field">Add a feed
                <input className="dl-input" type="url" value={url} placeholder="https://example.com/feed.xml" onChange={(e) => setUrl(e.target.value)} required />
              </label>
              <button type="submit" className="dl-btn is-primary" disabled={busy}><Icon name="plus" />Add feed</button>
            </form>
          )}
          <ul className="dl-card listcard" aria-label="Feeds">
            {data.feeds.map((f) => (
              <li className="bigrow feedrow" key={f.id}>
                <div className="grow">
                  <b>{nameOf(f)}</b>
                  <small className="url">{f.url}</small>
                  <small>{[folderName(f.folder_id) ?? 'No folder', f.tags.length > 0 && `tagged ${f.tags.join(', ')}`, f.score_threshold !== null && `limit ${f.score_threshold}`].filter(Boolean).join(', ')}</small>
                  {/* Nothing showed this once, and a feed was out for 43 days. */}
                  {f.last_error && (
                    <p className="dl-status"><Icon name="warn" className="is-error" />Failed {f.consecutive_failures} {f.consecutive_failures === 1 ? 'time' : 'times'}: {f.last_error}</p>
                  )}
                </div>
                {f.paused && <span className="dl-tag">Paused</span>}
                {isAdmin && (
                  <Menu label={`${nameOf(f)}, more`} items={
                    <>
                      <MenuItem icon="settings" onSelect={() => { setError(null); setEditing(f); }}>Edit feed</MenuItem>
                      {f.paused
                        ? <MenuItem icon="refresh" onSelect={() => void run(() => api.resumeFeed(f.id), `Resumed ${nameOf(f)}.`)}>Resume feed</MenuItem>
                        : <MenuItem icon="stop" onSelect={() => void run(() => api.pauseFeed(f.id), `Paused ${nameOf(f)}.`)}>Pause feed</MenuItem>}
                      <MenuItem icon="trash" danger onSelect={() => setAsking({ feed: f })}>Delete feed</MenuItem>
                    </>
                  } />
                )}
              </li>
            ))}
            {data.feeds.length === 0 && <li className="bigrow dl-muted">No feeds yet.</li>}
          </ul>
        </div>
        <div className="dl-stack">
          <Panel title="Folders">
            {data.folders.length === 0 && <p className="dl-muted">Folders group feeds in the sidebar.</p>}
            {data.folders.map((d) => (
              <div className="folderline" key={d.id}>
                {isAdmin ? (
                  <input className="dl-input" aria-label={`Name of folder ${d.name}`} defaultValue={d.name} onBlur={(e) => {
                    const name = e.target.value.trim();
                    if (name && name !== d.name) void run(() => api.renameFolder(d.id, name), 'Renamed the folder.');
                    else e.target.value = d.name;
                  }} />
                ) : <span className="grow">{d.name}</span>}
                <span className="dl-muted">{count(d.feeds)}</span>
                {isAdmin && <button type="button" className="dl-iconbtn" aria-label={`Delete folder ${d.name}`} onClick={() => setAsking({ folder: d })}><Icon name="trash" size={20} /></button>}
              </div>
            ))}
            {isAdmin && (
              <form className="folderline" onSubmit={(e) => {
                e.preventDefault();
                void run(() => api.createFolder(folder.trim()), 'Added the folder.').then((ok) => ok && setFolder(''));
              }}>
                <input className="dl-input" aria-label="New folder" placeholder="New folder" value={folder} onChange={(e) => setFolder(e.target.value)} required />
                <button type="submit" className="dl-btn" disabled={busy}><Icon name="plus" />Add folder</button>
              </form>
            )}
          </Panel>
          <Panel title="Move your feeds" sub="An OPML file works in every news reader.">
            <div className="inline">
              <button type="button" className="dl-btn" onClick={() => void run(async () => {
                const { blob, filename } = await api.exportOpml();
                downloadBlob(blob, filename);
              })}>Export feeds</button>
              {isAdmin && (
                <label className="dl-btn filebtn">Import feeds
                  <input type="file" className="dl-sr" accept=".opml,.xml,text/xml" onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void run(async () => { toast(`Added ${count((await api.importOpml(file)).added)}.`); });
                  }} />
                </label>
              )}
            </div>
          </Panel>
        </div>
      </div>
      {editing && (
        <EditFeed feed={editing} folders={data.folders} busy={busy} error={error} onClose={() => setEditing(null)}
                  onSave={(changes) => void run(changes, `Saved ${nameOf(editing)}.`).then((ok) => ok && setEditing(null))} />
      )}
      {asking && 'feed' in asking && (
        <ConfirmDialog title={`Delete ${nameOf(asking.feed)}?`} confirm="Delete feed" busy={busy} onClose={() => setAsking(null)}
                       onConfirm={() => void run(() => api.deleteFeed(asking.feed.id), `Deleted ${nameOf(asking.feed)}.`)}>
          Its articles go too. This can't be undone.
        </ConfirmDialog>
      )}
      {asking && 'folder' in asking && (
        <ConfirmDialog title={`Delete the folder ${asking.folder.name}?`} confirm="Delete folder" busy={busy} onClose={() => setAsking(null)}
                       onConfirm={() => void run(() => api.deleteFolder(asking.folder.id), `Deleted ${asking.folder.name}.`)}>
          Its feeds stay, just not in a folder.
        </ConfirmDialog>
      )}
    </>
  );
}

function EditFeed({ feed, folders, busy, error, onSave, onClose }: {
  feed: ManagedFeed;
  folders: FolderWithCount[];
  busy: boolean;
  error: string | null;
  onSave: (changes: () => Promise<void>) => void;
  onClose: () => void;
}) {
  const [folder, setFolder] = useState(String(feed.folder_id ?? ''));
  const [tags, setTags] = useState(feed.tags.join(', '));
  const [limit, setLimit] = useState(String(feed.score_threshold ?? ''));
  return (
    <Overlay kind="dialog" label={`Edit ${nameOf(feed)}`} onClose={onClose} width={480}>
      <h2>{nameOf(feed)}</h2>
      <form className="editform" onSubmit={(e) => {
        e.preventDefault();
        // Each one has its own endpoint; only what changed is sent.
        onSave(async () => {
          const folderId = folder === '' ? null : Number(folder);
          const threshold = limit === '' ? null : Number(limit);
          if (folderId !== feed.folder_id) await api.setFeedFolder(feed.id, folderId);
          if (tags !== feed.tags.join(', ')) await api.setFeedTags(feed.id, tags);
          if (threshold !== feed.score_threshold) await api.setFeedThreshold(feed.id, threshold);
        });
      }}>
        <label className="dl-field">Folder
          <select className="dl-select" value={folder} data-autofocus onChange={(e) => setFolder(e.target.value)}>
            <option value="">No folder</option>
            {folders.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className="dl-field">Tags
          <input className="dl-input" value={tags} placeholder="tech, local" onChange={(e) => setTags(e.target.value)} />
        </label>
        <label className="dl-field">Score limit
          <input className="dl-input" type="number" min="0" max="1" step="0.05" value={limit} placeholder="Same as every feed" onChange={(e) => setLimit(e.target.value)} />
          <span className="dl-hint">From 0 to 1. Articles under it are hidden.</span>
        </label>
        {error && <ErrorText>{error}</ErrorText>}
        <div className="dl-actions">
          <button type="button" className="dl-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="dl-btn is-primary" disabled={busy}>Save feed</button>
        </div>
      </form>
    </Overlay>
  );
}
