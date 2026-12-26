/** The admin pages' decisions, kept out of the components so they can be tested on their own. */

/** How much of a logged request or response shows before "Show all". */
export const CALL_TEXT_LIMIT = 2000;

/**
 * Whether a role change must be confirmed before it is sent. The web's `<select>`
 * commits on the first tap and cannot ask; here only the change that takes access
 * away does — promoting somebody is not a destructive action.
 */
export function asksBeforeRoleChange(currentRole: string, targetRole: string): boolean {
  return currentRole === 'admin' && targetRole !== 'admin';
}

/** True when a logged text is long enough to need the "Show all" control. */
export function isLongCallText(text: string, limit: number = CALL_TEXT_LIMIT): boolean {
  return text.length > limit;
}

/**
 * A logged request or response as it renders: whole when short or asked for in
 * full, otherwise the head plus a marker. The head is where a malformed prompt
 * shows up, so cutting there keeps what is worth reading first.
 */
export function callLogText(
  text: string,
  showAll: boolean = false,
  limit: number = CALL_TEXT_LIMIT,
): string {
  if (showAll || !isLongCallText(text, limit)) return text;
  return `${text.slice(0, limit)}\n…`;
}

/**
 * The pending work behind an empty log — "3 pending · 1 scoring". Empty here
 * means the caller writes "empty" itself: nothing queued and recording off look
 * identical otherwise.
 */
export function queueLabel(queue: Record<string, number>): string {
  return Object.entries(queue)
    .map(([state, count]) => `${count} ${state}`)
    .join(', ');
}
