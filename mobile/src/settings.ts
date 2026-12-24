/**
 * The Settings screen's pure logic, kept out of the panels so it can be tested
 * without a renderer (see admin.test.ts for why rendering is out). Every rule
 * here mirrors `web/src/screens/Settings.tsx`; the phone never applies less.
 */

import type { ModelAction } from '@shared/api';

/** Either the parsed value, or the sentence that says why the box can't be saved. */
export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * Whether the server has confirmed this job's model is missing on the LLM
 * server — the web's `a.installed === false`. null means it could not ask, and
 * unknown must not paint every row red.
 */
export function configuredModelMissing(action: Pick<ModelAction, 'installed'>): boolean {
  return action.installed === false;
}

/**
 * Whether an explicit model choice is absent from what the server reported —
 * the web keeps it in the list as "… — not installed" rather than silently
 * swapping it out, or the panel would show a model the server is not using.
 */
export function notInstalledOption(explicit: string, installed: string[]): boolean {
  return explicit !== '' && !installed.includes(explicit);
}

/**
 * The port box. Blank is a real choice — "fall back to the environment", which
 * is what the panel itself says when `using_env` is true — so it parses to null,
 * not to an error. Anything else must be one whole real port: saving text here
 * means every call fails later with nothing on screen to blame.
 */
export function parsePort(text: string): Parsed<number | null> {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true, value: null };
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: 'The port must be a whole number, or blank.' };
  }
  const n = Number(trimmed);
  if (n < 1 || n > 65535) {
    return { ok: false, error: 'The port must be between 1 and 65535.' };
  }
  return { ok: true, value: n };
}

/**
 * The retention-days box: a whole number of days, zero allowed (the web's
 * input says min=0). Blank is refused — the web coerces `Number('')` to 0,
 * which would mean "prune everything older than today", and an empty box must
 * never be able to say that.
 */
export function parseRetentionDays(text: string): Parsed<number> {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: 'Enter a whole number of days (0 or more).' };
  }
  return { ok: true, value: Number(trimmed) };
}

/**
 * Whether the model list failed because the server is busy rather than dead —
 * the web's regex over `installed_error`, in the same words as Test connection.
 * Busy asks for patience; it must not read like a setup that needs fixing.
 */
export function serverBusy(problem: string): boolean {
  return /\bis busy \(HTTP (503|429)\)/.test(problem);
}

/** The web's own question before the prune deletes articles. */
export function pruneMessage(articles: number): string {
  return `Delete ${articles} articles now?`;
}

/** The web's own question before wiping every reader's read state. */
export const CLEAR_READ_MESSAGE = 'Clear read articles for every reader?';
