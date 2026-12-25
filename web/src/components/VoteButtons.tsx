import type { Article } from '@shared/api';
import { cx, Icon } from '../daylight/ui';

export interface ArticleActions {
  onVote: (a: Article, value: 1 | -1) => void;
  onSave: (a: Article) => void;
}

/** Save, like and dislike, as icons. A vote is set, not toggled: pressing it again changes nothing. */
export function VoteButtons({ article, onVote, onSave, className }: ArticleActions & { article: Article; className?: string }) {
  const { saved, opinion } = article.state;
  const button = (label: string, icon: 'save' | 'up', on: boolean, run: () => void, down?: boolean) => (
    <button type="button" className="dl-iconbtn" title={label} aria-label={label} aria-pressed={on} onClick={run}>
      <Icon name={icon} size={22} className={cx(on && 'is-filled', down && 'is-down')} />
    </button>
  );
  return (
    <div className={cx('votes', className)} role="group" aria-label="Save and rate">
      {button(saved ? 'Saved' : 'Save', 'save', saved, () => onSave(article))}
      {button('Like', 'up', opinion === 'liked', () => opinion !== 'liked' && onVote(article, 1))}
      {button('Dislike', 'up', opinion === 'disliked', () => opinion !== 'disliked' && onVote(article, -1), true)}
    </div>
  );
}
