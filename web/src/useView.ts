import { useCallback, useSyncExternalStore } from 'react';

export const VIEWS = ['list', 'feeds', 'log', 'settings'] as const;
export type View = (typeof VIEWS)[number];

const subscribe = (notify: () => void) => {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
};

/** The open page, kept in the address (`#feeds`, `#settings/stats`) so back and reload work. */
export function useView() {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash).replace(/^#stats$/, '#settings/stats'); // where it used to be
  const [name, section] = hash.slice(1).split('/');
  const view: View = VIEWS.find((v) => v === name) ?? 'list';
  const go = useCallback((next: View, nextSection?: string) => {
    const target = next === 'list' ? '' : nextSection ? `${next}/${nextSection}` : next;
    if (window.location.hash.slice(1) !== target) window.location.hash = target;
    window.scrollTo(0, 0);
  }, []);
  return { view, section, go };
}
