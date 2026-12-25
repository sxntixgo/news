import { useId, type ReactNode } from 'react';
import { cx, Loading, Note } from '../daylight/ui';

/** One white card of settings, with its loading and failed states. */
export function Panel({ title, sub, loading, failed, onRetry, form, children }: {
  title: string;
  sub?: ReactNode;
  loading?: boolean;
  failed?: boolean;
  onRetry?: () => void;
  /** Fields under each other instead of rows. */
  form?: boolean;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <section className={cx('dl-card setcard', form && 'is-form')} aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {sub && <p className="dl-muted">{sub}</p>}
      {failed ? (
        <Note tone="err" action={onRetry && <button type="button" className="dl-btn" onClick={onRetry}>Try again</button>}>
          Could not load this.
        </Note>
      ) : loading ? <Loading rows={2} height={40} /> : children}
    </section>
  );
}

/** A labelled row: the control sits at the right. */
export function Row({ label, hint, children, as: Tag = 'label' }: {
  label: ReactNode; hint?: ReactNode; children?: ReactNode; as?: 'label' | 'div';
}) {
  return (
    <Tag className="dl-setting">
      <span>{label}{hint && <small>{hint}</small>}</span>
      {children}
    </Tag>
  );
}

export function Switch({ label, checked, disabled, onChange }: {
  label: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void;
}) {
  return (
    <input type="checkbox" role="switch" className="dl-switch" aria-label={label}
           checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
  );
}
