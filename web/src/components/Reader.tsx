import { useEffect, useState } from 'react';
import type { Article, ArticleDetail } from '@shared/api';
import { api } from '../api/client';
import { cx, Icon, Loading, Note, Overlay } from '../daylight/ui';
import { relativeTime } from '../relativeTime';
import { matchOf } from './ArticleCard';
import { VoteButtons, type ArticleActions } from './VoteButtons';

/** `pane`: beside the list. `panel`: over it, on narrower windows. `page`: phones. */
export type ReaderKind = 'pane' | 'panel' | 'page';

/**
 * The article. `blocks` arrive split and classified by the server. A group with an `aside` is
 * padding: it is folded, never dropped, so a wrong guess is one click away from being read.
 */
export function Reader({ id, listed, kind, feedName, onLoaded, onVote, onSave, onClose }: ArticleActions & {
  id: number;
  /** The same article in the list, when it is there: it carries the newest votes. */
  listed?: Article;
  kind: ReaderKind;
  feedName: (a: Article) => string | undefined;
  onLoaded: (a: Article) => void;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<ArticleDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let live = true;
    api.article(id).then(
      (d) => { if (live) { setDetail(d); setFailed(false); onLoaded(d); } },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [id, tries, onLoaded]);

  const article = listed ?? detail;
  const age = article && relativeTime(article.published_at);
  const where = article && [feedName(article), age && (age === 'now' ? 'just now' : `${age} ago`)].filter(Boolean).join(', ');
  const match = article && matchOf(article);
  const phone = kind === 'page';

  const facts = article && (
    <p className="readerfacts">
      {match && <span className="dl-tag is-accent" title={article.score_reason ?? undefined}>{match}</span>}
      <span>{where}</span>
    </p>
  );
  const browser = article && (
    <a className={cx('dl-iconbtn', phone && 'on-ground')} href={article.url} target="_blank" rel="noopener noreferrer"
       aria-label="Open in browser" title="Open in browser">
      <Icon name="open" size={22} />
    </a>
  );
  const body = (
    <div className="readerbody">
      {phone && facts}
      {article && <h1 className="readertitle">{article.title}</h1>}
      {failed && (
        <Note tone="err" action={<button type="button" className="dl-btn" onClick={() => setTries((n) => n + 1)}>Try again</button>}>
          Could not load this article.
        </Note>
      )}
      {!detail && !failed && <Loading rows={5} height={22} />}
      {detail && (
        <>
          {detail.original_title && <p className="dl-muted">Originally: {detail.original_title}</p>}
          {detail.description && <p className="lede">{detail.description}</p>}
          {!phone && detail.thumbnail_url && <img className="lead" src={detail.thumbnail_url} alt="" />}
          <div className="prose">
            {detail.blocks.map((group, i) => group.aside ? (
              <details className="aside-group" key={i}>
                <summary>{group.label ?? 'More from this page'}</summary>
                {group.blocks.map((b, j) => <BlockView block={b} key={j} />)}
              </details>
            ) : group.blocks.map((b, j) => <BlockView block={b} key={`${i}-${j}`} />))}
          </div>
        </>
      )}
    </div>
  );

  if (phone) {
    return (
      <Overlay kind="page" label="Article" onClose={onClose} className="readerpage">
        <div className="readertop">
          <button type="button" className="dl-iconbtn on-ground" aria-label="Back" onClick={onClose}><Icon name="back" /></button>
          {browser}
        </div>
        {article?.thumbnail_url && <img className="cover" src={article.thumbnail_url} alt="" />}
        <div className="sheet">{body}</div>
        {article && <VoteButtons article={article} onVote={onVote} onSave={onSave} className="ratebar" />}
      </Overlay>
    );
  }
  const inner = (
    <>
      <header>
        {facts}
        {article && <VoteButtons article={article} onVote={onVote} onSave={onSave} />}
        {browser}
        <button type="button" className="dl-iconbtn" aria-label="Close article" title="Close" onClick={onClose}><Icon name="close" size={22} /></button>
      </header>
      {body}
    </>
  );
  if (kind === 'panel') return <Overlay kind="panel" label="Article" onClose={onClose} width={680} className="readerpane">{inner}</Overlay>;
  return <section className="readerpane" aria-label="Article">{inner}</section>;
}

function BlockView({ block }: { block: ArticleDetail['blocks'][number]['blocks'][number] }) {
  if (block.type === 'ul') return <ul>{block.items.map((it, i) => <li key={i}>{it}</li>)}</ul>;
  if (block.type === 'embed') {
    // A link, never a real embed: the app must not load a third party's scripts.
    const name = block.platform === 'twitter' ? 'X' : 'Instagram';
    return (
      <a className="embed-card" href={block.url} target="_blank" rel="noopener noreferrer">
        <span><b>Open on {name}</b><small>{block.url.replace(/^https?:\/\//, '')}</small></span>
        <Icon name="open" size={20} />
      </a>
    );
  }
  return <p>{block.text}</p>;
}
