import { useSyncExternalStore } from 'react';
import * as SecureStore from 'expo-secure-store';

/**
 * What the reader chose about how the list looks — the same five settings the
 * web app keeps in `localStorage` (`web/src/theme.ts`, `density.ts`,
 * `photos.ts`, `photoSide.ts`, `tags.ts`).
 *
 * The words, the keys and the defaults are copied from those modules on purpose:
 * a phone that stores `"auto"` for the theme while the browser stores `"system"`
 * is two weeks of debugging away from a reader swearing the app forgot their
 * choice. SecureStore rather than `localStorage`, because there is no web
 * storage in React Native and this box (`expo-secure-store`, already a dependency
 * for credentials) is where anything persisted on a phone belongs.
 *
 * Nothing here imports a component: `App.tsx` hydrates once during its existing
 * bootstrap, the drawer reads through `usePreferences()`, and `theme.ts` resolves
 * the palette from the result. A store that cannot be read leaves the defaults —
 * the web loader is guarded for the same reason, and it earns it: the value is
 * read during render, so a throw here would put nothing on the screen.
 */

export type ThemePreference = 'light' | 'dark' | 'system';
export type Density = 'comfortable' | 'compact';
export type Photos = 'on' | 'off';
export type PhotoSide = 'left' | 'right';
export type Tags = 'on' | 'off';

/** What the list is ordered by. The web keeps this in component state, not in
 *  storage — it is a view of today's pile, not a preference to remember — and
 *  so does the phone. */
export type Sort = 'date' | 'score';

export interface Preferences {
  theme: ThemePreference;
  density: Density;
  photos: Photos;
  photoSide: PhotoSide;
  tags: Tags;
}

/** Store keys, verbatim from the web modules (`photo-side`, not `photoSide`). */
export const THEME_KEY = 'theme';
export const DENSITY_KEY = 'density';
export const PHOTOS_KEY = 'photos';
export const PHOTO_SIDE_KEY = 'photo-side';
export const TAGS_KEY = 'tags';

export const PREFERENCE_KEYS = [
  THEME_KEY,
  DENSITY_KEY,
  PHOTOS_KEY,
  PHOTO_SIDE_KEY,
  TAGS_KEY,
] as const;

const THEMES: readonly ThemePreference[] = ['light', 'dark', 'system'];
const DENSITIES: readonly Density[] = ['comfortable', 'compact'];
const SWITCHES: readonly ('on' | 'off')[] = ['on', 'off'];
const SIDES: readonly PhotoSide[] = ['left', 'right'];

export const DEFAULT_PREFERENCES: Preferences = {
  theme: 'system',
  density: 'comfortable',
  photos: 'on',
  photoSide: 'right',
  tags: 'off',
};

/**
 * The web loaders' one shared step: a stored value counts only if it is a word
 * the module knows. Anything else — empty, hand-edited, written by a future
 * version that invented a fourth theme — falls back to the default.
 */
export function parseStored<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return typeof raw === 'string' && (allowed as readonly string[]).includes(raw)
    ? (raw as T)
    : fallback;
}

/** Every stored word for one preference, or the defaults when any read fails. */
export async function readPreferences(): Promise<Preferences> {
  const [theme, density, photos, photoSide, tags] = await Promise.all([
    read(THEME_KEY),
    read(DENSITY_KEY),
    read(PHOTOS_KEY),
    read(PHOTO_SIDE_KEY),
    read(TAGS_KEY),
  ]);
  return {
    theme: parseStored(theme, THEMES, DEFAULT_PREFERENCES.theme),
    density: parseStored(density, DENSITIES, DEFAULT_PREFERENCES.density),
    photos: parseStored(photos, SWITCHES, DEFAULT_PREFERENCES.photos),
    photoSide: parseStored(photoSide, SIDES, DEFAULT_PREFERENCES.photoSide),
    tags: parseStored(tags, SWITCHES, DEFAULT_PREFERENCES.tags),
  };
}

async function read(key: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ store */

let current: Preferences = DEFAULT_PREFERENCES;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of [...listeners]) listener();
}

/** The hydrated preferences, read without subscribing. `theme.ts` is not the
 *  only place that needs them outside a render. */
export function getPreferences(): Preferences {
  return current;
}

export function subscribePreferences(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Read the store and publish it. Called once from `App.tsx`'s bootstrap; until
 *  it resolves every reader is on the web defaults, which is what a fresh
 *  install sees anyway. */
export async function hydratePreferences(): Promise<void> {
  const next = await readPreferences();
  if (next.theme !== current.theme
    || next.density !== current.density
    || next.photos !== current.photos
    || next.photoSide !== current.photoSide
    || next.tags !== current.tags) {
    current = next;
    emit();
  }
}

/** Change one preference: publish it now, persist it when the store answers. */
export function setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]): void {
  if (current[key] === value) return;
  current = { ...current, [key]: value };
  emit();
  const storedKey = keyOf(key);
  // A store failure is invisible to the reader and should stay that way: the
  // choice holds for this session and is simply not remembered next launch.
  void SecureStore.setItemAsync(storedKey, value).catch(() => undefined);
}

function keyOf(key: keyof Preferences): string {
  switch (key) {
    case 'theme':
      return THEME_KEY;
    case 'density':
      return DENSITY_KEY;
    case 'photos':
      return PHOTOS_KEY;
    case 'photoSide':
      return PHOTO_SIDE_KEY;
    case 'tags':
      return TAGS_KEY;
  }
}

/** The reader's display choices, re-rendering the caller when one changes. */
export function usePreferences(): Preferences {
  // `subscribe` is stable and `getPreferences` returns the same object until
  // something changes, so this cannot loop.
  return useSyncExternalStore(subscribePreferences, getPreferences, getPreferences);
}

/* ------------------------------------------------------------------- card */

/**
 * Every number `App.css` gives the article card below 900px — which is the base,
 * not an override: the web stylesheet is written for the phone first and only
 * widened in one desktop block. It lives here as a function of the preferences
 * because that mapping (compact hides the summary; photos off removes the image)
 * is what goes wrong silently when either side changes, and it has to be testable
 * without a renderer.
 */
export interface CardLayout {
  compact: boolean;
  showPhoto: boolean;
  photoOnLeft: boolean;
  showSummary: boolean;
  showTag: boolean;

  titleSize: number;
  titleLineHeight: number;
  summarySize: number;
  summaryLineHeight: number;
  /** `.article-summary { margin-top: 4px }` */
  summaryGap: number;

  thumb: number;
  /** The float's gutter (`margin-left/right: 16px`). */
  photoGap: number;

  /** `.article-row { padding: 5px 0 }`, 4px in compact. */
  rowPaddingY: number;
  /** `.article-row { gap: 5px }` — the largest gap inside a card. */
  innerGap: number;
  /** `#article-list { gap: 7px }` — separation between two stories. */
  listGap: number;

  metaSize: number;
  metaLetterSpacing: number;
  actionGap: number;
  actionSize: number;
  /** `[data-tags='on'] .meta-tag { max-width: 13ch }` */
  tagMaxChars: number;
}

export function cardLayout(prefs: Preferences): CardLayout {
  const compact = prefs.density === 'compact';
  return {
    compact,
    showPhoto: prefs.photos !== 'off',
    photoOnLeft: prefs.photoSide === 'left',
    // Compact is the summary leaving and one pixel off the row's padding. Not
    // the type: the web changes no font size here, so neither does this.
    showSummary: !compact,
    showTag: prefs.tags === 'on',

    titleSize: 15,
    titleLineHeight: 21,
    summarySize: 13,
    summaryLineHeight: 20,
    summaryGap: 4,

    thumb: 76,
    photoGap: 16,

    rowPaddingY: compact ? 4 : 5,
    innerGap: 5,
    listGap: 7,

    metaSize: 11,
    metaLetterSpacing: 0.44,
    actionGap: 18,
    actionSize: 12,
    tagMaxChars: 13,
  };
}
