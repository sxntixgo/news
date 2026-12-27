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

function loadCollapsed(): Set<string> {
  try {
    const raw = localStorage.getItem(COLLAPSE_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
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
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const toggle = useCallback((name: string) => {
    const next = loadCollapsed();
    if (!next.delete(name)) next.add(name);
    try {
      localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...next]));
    } catch {
      /* private mode: folding still works, it just forgets */
    }
    setCollapsed(next);
  }, []);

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

  const all = !!filter && filter.feed === undefined && filter.folder === undefined && !filter.saved && !filter.hidden;
  return (
    <div className="feedtree">
      <FeedRow label="All feeds" count={feeds?.unread} current={all} onClick={() => onChoose({})} />
      {folders.length === 0 ? rows(unfiled) : (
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
  return (
    <div className="feedtree is-kept">
      <button type="button" className="dl-nav" aria-current={filter?.saved ? 'page' : undefined} onClick={() => onChoose({ saved: true })}>
        <Icon name="save" /><span>Saved</span>{!!feeds?.saved && <small>{feeds.saved}</small>}
      </button>
      <button type="button" className="dl-nav" aria-current={filter?.hidden && filter.feed === undefined ? 'page' : undefined}
              onClick={() => onChoose({ hidden: true })}>
        <Icon name="eyeoff" /><span>Hidden</span>{!!feeds?.hidden && <small>{feeds.hidden}</small>}
      </button>
      <button type="button" className="dl-nav" aria-current={filter?.dismissed && filter.feed === undefined ? 'page' : undefined}
              onClick={() => onChoose({ dismissed: true })}>
        <Icon name="allread" /><span>Read</span>{!!feeds?.read && <small>{feeds.read}</small>}
      </button>
      {filter?.dismissed && (feeds?.feeds ?? []).filter((f) => (f.read ?? 1) > 0).map((f) => (
        <FeedRow key={f.id} nested label={f.title} count={f.read ?? 0} current={filter.feed === f.id}
                 onClick={() => onChoose({ dismissed: true, feed: f.id })} />
      ))}
      {filter?.hidden && (feeds?.feeds ?? []).filter((f) => f.hidden > 0).map((f) => (
        <FeedRow key={f.id} nested label={f.title} count={f.hidden} current={filter.feed === f.id}
                 onClick={() => onChoose({ hidden: true, feed: f.id })} />
      ))}
    </div>
  );
}
