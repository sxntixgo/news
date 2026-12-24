/**
 * The Profile screen's decision logic, tested without a renderer — component
 * tests do not run under jest-expo with React 19 (see logic.test.ts), and the
 * mistakes that happened on the web lived in exactly these two rules.
 */
import type { TokenSummary } from '@shared/api';

import { nextStance, sortTokens, tokenUsageLabel } from './profile';

describe('stance buttons', () => {
  it('sets a stance from neutral', () => {
    expect(nextStance(null, 'more')).toBe('more');
    expect(nextStance(null, 'hide')).toBe('hide');
  });

  it('clears the active one — pressing ▲ again means "stop", as on the web', () => {
    expect(nextStance('more', 'more')).toBeNull();
    expect(nextStance('hide', 'hide')).toBeNull();
  });

  it('switches sides instead of clearing', () => {
    expect(nextStance('more', 'hide')).toBe('hide');
    expect(nextStance('hide', 'more')).toBe('more');
  });

  it('treats a stance it does not recognise as no stance', () => {
    // The server column is a string; anything else must still let ▲ set.
    expect(nextStance('neutral', 'more')).toBe('more');
  });
});

function token(id: number, last_used_at: string | null, created_at: string | null): TokenSummary {
  return { id, name: `device ${id}`, created_at, last_used_at };
}

describe('token usage labels', () => {
  it('shows the day of last use', () => {
    expect(tokenUsageLabel(token(1, '2026-12-01T08:30:00Z', null))).toBe('Last used 2026-12-01');
  });

  it('says so when a device never came back', () => {
    expect(tokenUsageLabel(token(2, null, '2026-12-02T08:30:00Z'))).toBe('Never used');
  });
});

describe('token ordering', () => {
  it('puts the most recently used device first', () => {
    const old = token(1, '2026-01-05T10:00:00Z', '2025-11-01T10:00:00Z');
    const fresh = token(2, '2026-12-20T10:00:00Z', '2025-11-02T10:00:00Z');
    expect(sortTokens([old, fresh]).map((t) => t.id)).toEqual([2, 1]);
  });

  it('sends never-used tokens to the bottom, newest created first', () => {
    const used = token(1, '2026-01-05T10:00:00Z', '2025-11-01T10:00:00Z');
    const staleUnused = token(2, null, '2025-06-01T10:00:00Z');
    const freshUnused = token(3, null, '2026-12-22T10:00:00Z');
    expect(sortTokens([staleUnused, used, freshUnused]).map((t) => t.id)).toEqual([1, 3, 2]);
  });

  it('orders tokens that were never created by id', () => {
    const a = token(1, null, null);
    const b = token(2, null, null);
    expect(sortTokens([a, b]).map((t) => t.id)).toEqual([2, 1]);
  });

  it('does not reorder the caller list in place', () => {
    // React state mutation would re-render nothing while hiding the change.
    const a = token(1, '2026-01-05T10:00:00Z', null);
    const b = token(2, '2026-12-20T10:00:00Z', null);
    const list = [a, b];
    sortTokens(list);
    expect(list.map((t) => t.id)).toEqual([1, 2]);
  });
});
