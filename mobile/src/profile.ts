import type { TokenSummary } from '@shared/api';

/** A reader's stance on one topic; null is "neutral". */
export type Stance = 'more' | 'hide' | null;

/**
 * The stance after a ▲/▼ press: pressing the active one clears it, the other
 * sets. The web screen has three buttons and no memory of why ▲ was lit —
 * this is the rule it renders from.
 */
export function nextStance(current: string | null, pressed: Exclude<Stance, null>): Stance {
  return current === pressed ? null : pressed;
}

/** The usage line under a token's name. Never shows the token — summaries only. */
export function tokenUsageLabel(token: TokenSummary): string {
  // ISO timestamps: the leading day is a slice, not a parse.
  return token.last_used_at ? `Last used ${token.last_used_at.slice(0, 10)}` : 'Never used';
}

/** Descending compare for possibly-missing ISO strings; missing sorts last. */
function desc(a: string | null, b: string | null): number {
  const x = a ?? '';
  const y = b ?? '';
  return x < y ? 1 : x > y ? -1 : 0;
}

/**
 * The device list the reader recognises first: most recently used on top,
 * never-used tokens at the bottom (newest created first), id breaking any tie
 * so two rows can never swap between renders.
 */
export function sortTokens(tokens: TokenSummary[]): TokenSummary[] {
  return [...tokens].sort(
    (a, b) =>
      desc(a.last_used_at, b.last_used_at) ||
      desc(a.created_at, b.created_at) ||
      b.id - a.id,
  );
}
