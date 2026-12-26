import { useRef, useState } from 'react';
import type { Article } from '@shared/api';
import { Empty, Icon } from '../daylight/ui';
import { relativeTime } from '../relativeTime';
import { matchOf } from './ArticleCard';
import type { ArticleActions } from './VoteButtons';

/** Matches the transition of `.single-card` in news.css. */
const EXIT_MS = 250;

/**
 * One story at a time: like or dislike moves on to the next. It shows the summary only; Open gives
 * the whole article. `App` owns the index.
 */
export function SingleStory({ articles, index, feedName, onAdvance, onVote, onSave, onOpen, onExit }: ArticleActions & {
  articles: Article[];
  index: number;
  feedName: (a: Article) => string | undefined;
  onAdvance: (next: number) => void;
  onOpen: (a: Article) => void;
  onExit: () => void;
}) {
  const card = useRef<HTMLElement>(null);
  // Not state: a drag repaints on every move.
  const drag = useRef({ x0: 0, dragging: false });
  const [leaving, setLeaving] = useState<'left' | 'right' | null>(null);
  const article = articles[index];

  if (!article) {
    return (
      <Empty icon="cards" title="No more stories" action={<button type="button" className="dl-btn" onClick={onExit}>Back to the list</button>}>
        You went through this list.
      </Empty>
    );
  }

  function commit(direction: 'left' | 'right', value: 1 | -1) {
    if (leaving) return;
    onVote(article!, value);
    if (card.current) card.current.style.cssText = '';
    setLeaving(direction);
    window.setTimeout(() => {
      setLeaving(null);
      window.scrollTo(0, 0); // the next story starts at its top, not where this one was scrolled to
      onAdvance(index + 1);
    }, EXIT_MS);
  }
  function onTouchMove(e: React.TouchEvent) {
    const dx = e.touches[0]!.clientX - drag.current.x0;
    if (!drag.current.dragging && Math.abs(dx) < 8) return;
    drag.current.dragging = true;
    if (card.current) card.current.style.transform = `translateX(${dx}px)`;
  }
  function onTouchEnd(e: React.TouchEvent) {
    const el = card.current;
    if (!el || !drag.current.dragging) return;
    drag.current.dragging = false;
    const dx = e.changedTouches[0]!.clientX - drag.current.x0;
    if (Math.abs(dx) / el.offsetWidth > 0.4) commit(dx > 0 ? 'right' : 'left', dx > 0 ? 1 : -1);
    else el.style.transform = '';
  }

  const match = matchOf(article);
  return (
    <div className="single-story">
      <header>
        <h1>{index + 1} of {articles.length}</h1>
        <button type="button" className="dl-iconbtn" aria-label={article.state.saved ? 'Saved' : 'Save'} title="Save"
                aria-pressed={article.state.saved} onClick={() => onSave(article)}>
          <Icon name="save" size={22} className={article.state.saved ? 'is-filled' : undefined} />
        </button>
        <button type="button" className="dl-iconbtn" aria-label="Back to the list" title="Back to the list" onClick={onExit}><Icon name="close" size={22} /></button>
      </header>
      <article key={article.id} ref={card} className={leaving ? `single-card leaving-${leaving}` : 'single-card'}
               onTouchStart={(e) => { drag.current = { x0: e.touches[0]!.clientX, dragging: false }; }}
               onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
        {article.thumbnail_url && <img src={article.thumbnail_url} alt="" />}
        <div>
          <p className="readerfacts">
            {match && <span className="dl-tag is-accent" title={article.score_reason ?? undefined}>{match}</span>}
            <span>{[feedName(article), relativeTime(article.published_at)].filter(Boolean).join(', ')}</span>
          </p>
          <h2>{article.title}</h2>
          {article.summary && <p className="dl-muted">{article.summary}</p>}
          {article.topics.length > 0 && <p className="single-tags">{article.topics.join(', ')}</p>}
        </div>
      </article>
      <div className="single-actions">
        <button type="button" aria-label="Dislike" title="Dislike" onClick={() => commit('left', -1)}><Icon name="up" size={28} className="is-down" /></button>
        <button type="button" className="dl-btn is-primary" onClick={() => onOpen(article)}>Open</button>
        <button type="button" aria-label="Like" title="Like" onClick={() => commit('right', 1)}><Icon name="up" size={28} /></button>
      </div>
    </div>
  );
}
