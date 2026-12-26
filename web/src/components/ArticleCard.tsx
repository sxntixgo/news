import { useEffect, useRef } from 'react';
import type { Article } from '@shared/api';
import { cx } from '../daylight/ui';
import { relativeTime } from '../relativeTime';
import { swipeJustHandled } from '../useSwipe';
import { VoteButtons, type ArticleActions } from './VoteButtons';

export const matchOf = (a: Article) => (a.score === null ? null : `${Math.round(a.score * 100)} match`);

/**
 * One row of the reading list. Everything shown was decided by the server: `title` is already the
 * plain headline, `duplicate_count` is how many other feeds carried the story.
 */
export function ArticleCard({ article, onOpen, onVote, onSave, onTopic, feedName, focused, current }: ArticleActions & {
  article: Article;
  onOpen: (a: Article) => void;
  onTopic: (topic: string) => void;
  feedName?: string;
  /** Where j and k are. */
  focused?: boolean;
  /** Open beside the list. */
  current?: boolean;
}) {
  const row = useRef<HTMLElement>(null);
  useEffect(() => { if (focused || current) row.current?.scrollIntoView({ block: 'nearest' }); }, [focused, current]);

  // The whole card opens the article, except its own buttons and links.
  function openFromBody(e: React.MouseEvent) {
    if ((e.target as HTMLElement).closest('button, a, input')) return;
    if (swipeJustHandled()) return;
    onOpen(article);
  }

  const s = article.state;
  const match = matchOf(article);
  const facts = [
    feedName,
    relativeTime(article.published_at),
    article.duplicate_count > 0 && `${article.duplicate_count} other ${article.duplicate_count === 1 ? 'feed' : 'feeds'}`,
  ].filter(Boolean).join(', ');
  const topic = article.topics[0];

  return (
    <article ref={row} id={`card-${article.id}`} onClick={openFromBody} aria-current={current ? 'true' : undefined}
             className={cx('article-row', s.read && 'read', s.dismissed && 'dismissed', focused && 'focused')}>
      <div className="article-head">
        <div className="article-text">
          <h2>
            <button type="button" className="article-title" onClick={() => onOpen(article)}>{article.title}</button>
          </h2>
          {article.summary && <p className="article-summary">{article.summary}</p>}
          {article.hidden && article.score_reason && <p className="hidden-reason">Hidden: {article.score_reason}</p>}
        </div>
        {article.thumbnail_url && <img className="article-thumb" src={article.thumbnail_url} alt="" loading="lazy" />}
      </div>
      <div className="article-meta">
        <span className="facts" title={article.score_reason ?? undefined}>
          {match && <b>{match}</b>}{match && facts && ', '}{facts}
        </span>
        {topic && (
          <button type="button" className="dl-tag meta-tag" title={`Show only ${topic}`} onClick={() => onTopic(topic)}>{topic}</button>
        )}
        <VoteButtons article={article} onVote={onVote} onSave={onSave} />
      </div>
    </article>
  );
}
