import { useCallback, useState } from 'react';
import type { Feed, FeedList } from '@shared/api';
import { Icon } from '../daylight/ui';
import type { Filter } from '../filter';

/**
 * All feeds, the folders and the feeds in them.
 *
 * Folders fold, and the folded set is remembered per device: a UI preference, not a credential.
 */
const COLLAPSE_KEY = 'sidebar-collapsed';
/** Hidden and Read list their feeds when opened: the opposite default, so its own set. */
const OPEN_KEY = 'sidebar-open';

function loadSet(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

/** One remembered set of names, and a toggle that re-reads the store first (another tree may have written it). */
function useStoredSet(key: string): [Set<string>, (name: string, on?: boolean) => void] {
  const [set, setSet] = useState(() => loadSet(key));
  const toggle = useCallback((name: string, on?: boolean) => {
    const next = loadSet(key);
    if (on ?? !next.has(name)) next.add(name); else next.delete(name);
    try {
      localStorage.setItem(key, JSON.stringify([...next]));
    } catch {
      /* private mode: folding still works, it just forgets */
    }
    setSet(next);
  }, [key]);
  return [set, toggle];
}

/** The caret at the end of a row with rows under it. */
function Caret({ label, open, onToggle }: { label: string; open: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="dl-iconbtn caret" aria-expanded={open} aria-label={`${open ? 'Close' : 'Open'} ${label}`} onClick={onToggle}>
      <Icon name={open ? 'down' : 'right'} size={20} />
    </button>
  );
}

interface TreeProps {
  feeds: FeedList | null;
  /** null while another page is open: nothing in the tree is current. */
  filter: Filter | null;
  onChoose: (filter: Filter) => void;
}

function FeedRow({ label, count, current, nested, onClick }: {
  label: string; count?: number; current: boolean; nested?: boolean; onClick: () => void;
}) {
  return (
    <button type="button" className={nested ? 'dl-nav is-nested' : 'dl-nav'} aria-current={current ? 'page' : undefined} onClick={onClick}>
      {!nested && <Icon name="paper" />}
      <span>{label}</span>
      {!!count && <small>{count}</small>}
    </button>
  );
}

export function FeedTree({ feeds, filter, onChoose }: TreeProps) {
  const [collapsed, toggle] = useStoredSet(COLLAPSE_KEY);

  const folders = feeds?.folders ?? [];
  const inFolder = (id: number) => (feeds?.feeds ?? []).filter((f) => f.folder_id === id);
  // A folder the list does not know counts as none, so no feed can disappear.
  const unfiled = (feeds?.feeds ?? []).filter((f) => !folders.some((d) => d.id === f.folder_id));

  const rows = (list: Feed[]) => list.map((f) => (
    <FeedRow key={f.id} nested label={f.title} count={f.unread}
             current={!!filter && filter.feed === f.id && !filter.hidden}
             onClick={() => onChoose({ feed: f.id })} />
  ));

  /** Without an `id` ("No folder") there is nothing to ask the server for, so the name is only a heading. */
  const folder = (key: string, label: string, list: Feed[], id?: number) => {
    const shut = collapsed.has(key);
    const unread = list.reduce((n, f) => n + f.unread, 0);
    const name = <><span>{label}</span>{unread > 0 && <small>{unread}</small>}</>;
    return (
      <div role="group" aria-label={label} key={key}>
        <div className="folderrow">
          <button type="button" className="dl-iconbtn" aria-expanded={!shut}
                  aria-label={`${shut ? 'Open' : 'Close'} ${label}`} onClick={() => toggle(key)}>
            <Icon name={shut ? 'right' : 'down'} size={20} />
          </button>
          {id === undefined ? <div className="dl-nav">{name}</div> : (
            <button type="button" className="dl-nav" aria-current={filter?.folder === id ? 'page' : undefined}
                    onClick={() => onChoose({ folder: id })}>{name}</button>
          )}
        </div>
        {!shut && rows(list)}
      </div>
    );
  };

  const all = !!filter && filter.feed === undefined && filter.folder === undefined && !filter.saved && !filter.hidden && !filter.dismissed;
  const allOpen = !collapsed.has('all');
  return (
    <div className="feedtree">
      <div className="toprow">
        <FeedRow label="All feeds" count={feeds?.unread} current={all} onClick={() => onChoose({})} />
        <Caret label="All feeds" open={allOpen} onToggle={() => toggle('all')} />
      </div>
      {!allOpen ? null : folders.length === 0 ? rows(unfiled) : (
        <>
          {folders.map((d) => folder(`folder-${d.id}`, d.name, inFolder(d.id), d.id))}
          {unfiled.length > 0 && folder('unfiled', 'No folder', unfiled)}
        </>
      )}
    </div>
  );
}

/** Saved and Hidden. While Hidden is open, the feeds that hide something are listed under it. */
export function KeptRows({ feeds, filter, onChoose }: TreeProps) {
  const [open, toggle] = useStoredSet(OPEN_KEY);
  /** Choosing Hidden or Read opens its feeds too. */
  const pick = (name: string, next: Filter) => { toggle(name, true); onChoose(next); };
  const hiddenOpen = open.has('hidden');
  const readOpen = open.has('read');
  return (
    <div className="feedtree is-kept">
      <div className="toprow">
        <button type="button" className="dl-nav" aria-current={filter?.saved ? 'page' : undefined} onClick={() => onChoose({ saved: true })}>
          <Icon name="save" /><span>Saved</span>{!!feeds?.saved && <small>{feeds.saved}</small>}
        </button>
        <span className="caret" />
      </div>
      <div className="toprow">
        <button type="button" className="dl-nav" aria-current={filter?.hidden && filter.feed === undefined ? 'page' : undefined}
                onClick={() => pick('hidden', { hidden: true })}>
          <Icon name="eyeoff" /><span>Hidden</span>{!!feeds?.hidden && <small>{feeds.hidden}</small>}
        </button>
        <Caret label="Hidden" open={hiddenOpen} onToggle={() => toggle('hidden')} />
      </div>
      {hiddenOpen && (feeds?.feeds ?? []).filter((f) => f.hidden > 0).map((f) => (
        <FeedRow key={f.id} nested label={f.title} count={f.hidden} current={!!filter?.hidden && filter.feed === f.id}
                 onClick={() => onChoose({ hidden: true, feed: f.id })} />
      ))}
      <div className="toprow">
        <button type="button" className="dl-nav" aria-current={filter?.dismissed && filter.feed === undefined ? 'page' : undefined}
                onClick={() => pick('read', { dismissed: true })}>
          <Icon name="allread" /><span>Read</span>{!!feeds?.read && <small>{feeds.read}</small>}
        </button>
        <Caret label="Read" open={readOpen} onToggle={() => toggle('read')} />
      </div>
      {readOpen && (feeds?.feeds ?? []).filter((f) => (f.read ?? 1) > 0).map((f) => (
        <FeedRow key={f.id} nested label={f.title} count={f.read ?? 0} current={!!filter?.dismissed && filter.feed === f.id}
                 onClick={() => onChoose({ dismissed: true, feed: f.id })} />
      ))}
    </div>
  );
}
