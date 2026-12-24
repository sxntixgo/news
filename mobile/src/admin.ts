/**
 * The admin screens' decisions, kept out of the components so they can be tested
 * without a renderer (see `__tests__/logic.test.ts` for why rendering is out).
 */

/** How much of a logged request or response shows before "Show all". */
export const CALL_TEXT_LIMIT = 2000;

/**
 * Whether one row may offer Delete: never your own. The web hides the button on
 * your row so it does not show a dead control, and the server answers that same
 * attempt with 409 "You cannot delete your own account.".
 *
 * Everything else — above all the last admin — stays the server's call: the web
 * offers the action and shows its refusal verbatim, and this mirrors that.
 */
export function canDeleteUser(rowId: number, meId: number | null): boolean {
  return rowId !== meId;
}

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
    .join(' · ');
}
