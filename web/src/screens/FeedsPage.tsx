import type { FeedList } from '@shared/api';
import { FeedTree, KeptRows } from '../components/FeedTree';
import { PageHead } from '../daylight/Shell';
import { Icon, type IconName } from '../daylight/ui';
import type { Filter } from '../filter';
import type { View } from '../useView';

/** Phones: what the sidebar holds on wider screens. */
export function FeedsPage({ feeds, filter, isAdmin, onChoose, go }: {
  feeds: FeedList | null;
  filter: Filter;
  isAdmin: boolean;
  onChoose: (f: Filter) => void;
  go: (view: View, section?: string) => void;
}) {
  const row = (label: string, icon: IconName, onClick: () => void) => (
    <button type="button" className="dl-nav" onClick={onClick}><Icon name={icon} /><span>{label}</span></button>
  );
  return (
    <>
      <PageHead title="Feeds" aside={isAdmin && <button type="button" className="dl-btn on-ground" onClick={() => go('settings', 'feeds')}>Edit</button>} />
      <div className="dl-card treecard"><FeedTree feeds={feeds} filter={filter} onChoose={onChoose} /></div>
      <div className="dl-card treecard"><KeptRows feeds={feeds} filter={filter} onChoose={onChoose} /></div>
      <div className="dl-card treecard">
        {isAdmin && row('Your stats', 'bars', () => go('stats'))}
        {row('Settings', 'settings', () => go('settings'))}
      </div>
    </>
  );
}
