/**
 * True when the event came from somewhere the reader is typing.
 *
 * Without this, searching for "jklo" scrolls the list and likes things. It is
 * the guard every global shortcut needs, and the reason to have one place that
 * decides rather than a repeated check per handler.
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return (
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT' ||
    el.isContentEditable
  );
}

/** What `?` shows. One list, so the sheet cannot drift from the handlers in App. */
export const SHORTCUTS: { title: string; keys: [string[], string][] }[] = [
  {
    title: 'Anywhere',
    keys: [[['/'], 'Search'], [['Ctrl K', '⌘ K'], 'Open the command palette'], [['?'], 'Show this list'], [['Esc'], 'Close what is open']],
  },
  {
    title: 'In the list',
    keys: [
      [['j'], 'Next article'], [['k'], 'Previous article'], [['r'], 'Read it here'], [['o'], 'Open it in a new tab'],
      [['l'], 'Like it'], [['d'], 'Dislike it'], [['s'], 'Save it'], [['Shift D'], 'Mark all read'],
    ],
  },
  { title: 'In an article', keys: [[['→'], 'The next one'], [['←'], 'The one before']] },
];
