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
/** The "93 match" beside each row: the relevance score. */
export type Score = 'on' | 'off';
/** How big the article titles in the list and the reader's text are. */
export type TextSize = 'small' | 'normal' | 'large';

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
  score: Score;
  textSize: TextSize;
}

/** Store keys, verbatim from the web modules (`photo-side`, not `photoSide`). */
export const THEME_KEY = 'theme';
export const DENSITY_KEY = 'density';
export const PHOTOS_KEY = 'photos';
export const PHOTO_SIDE_KEY = 'photo-side';
export const TAGS_KEY = 'tags';
export const SCORE_KEY = 'score';
export const TEXT_SIZE_KEY = 'text-size';

export const PREFERENCE_KEYS = [
  THEME_KEY,
  DENSITY_KEY,
  PHOTOS_KEY,
  PHOTO_SIDE_KEY,
  TAGS_KEY,
  SCORE_KEY,
  TEXT_SIZE_KEY,
] as const;

const THEMES: readonly ThemePreference[] = ['light', 'dark', 'system'];
const DENSITIES: readonly Density[] = ['comfortable', 'compact'];
const SWITCHES: readonly ('on' | 'off')[] = ['on', 'off'];
const SIDES: readonly PhotoSide[] = ['left', 'right'];
const TEXT_SIZES: readonly TextSize[] = ['small', 'normal', 'large'];

export const DEFAULT_PREFERENCES: Preferences = {
  theme: 'system',
  density: 'comfortable',
  photos: 'on',
  photoSide: 'right',
  tags: 'off',
  score: 'on',
  textSize: 'normal',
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
  const [theme, density, photos, photoSide, tags, score, textSize] = await Promise.all([
    read(THEME_KEY),
    read(DENSITY_KEY),
    read(PHOTOS_KEY),
    read(PHOTO_SIDE_KEY),
    read(TAGS_KEY),
    read(SCORE_KEY),
    read(TEXT_SIZE_KEY),
  ]);
  return {
    theme: parseStored(theme, THEMES, DEFAULT_PREFERENCES.theme),
    density: parseStored(density, DENSITIES, DEFAULT_PREFERENCES.density),
    photos: parseStored(photos, SWITCHES, DEFAULT_PREFERENCES.photos),
    photoSide: parseStored(photoSide, SIDES, DEFAULT_PREFERENCES.photoSide),
    tags: parseStored(tags, SWITCHES, DEFAULT_PREFERENCES.tags),
    score: parseStored(score, SWITCHES, DEFAULT_PREFERENCES.score),
    textSize: parseStored(textSize, TEXT_SIZES, DEFAULT_PREFERENCES.textSize),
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
    || next.tags !== current.tags
    || next.score !== current.score
    || next.textSize !== current.textSize) {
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
    case 'score':
      return SCORE_KEY;
    case 'textSize':
      return TEXT_SIZE_KEY;
  }
}

/** The reader's display choices, re-rendering the caller when one changes. */
export function usePreferences(): Preferences {
  // `subscribe` is stable and `getPreferences` returns the same object until
  // something changes, so this cannot loop.
  return useSyncExternalStore(subscribePreferences, getPreferences, getPreferences);
}

/* ------------------------------------------------------------------- card */

/** What the reader's choices leave of a row in the list. */
export interface CardLayout {
  showPhoto: boolean;
  photoOnLeft: boolean;
  showSummary: boolean;
  showTag: boolean;
  showScore: boolean;
}

export function cardLayout(prefs: Preferences): CardLayout {
  return {
    showPhoto: prefs.photos === 'on',
    photoOnLeft: prefs.photoSide === 'left',
    showSummary: prefs.density !== 'compact',
    showTag: prefs.tags === 'on',
    showScore: prefs.score === 'on',
  };
}

/* -------------------------------------------------------------- text size */

/** How much Text size scales the article titles and the reader. */
export const TEXT_SCALE: Record<TextSize, number> = { small: 0.88, normal: 1, large: 1.15 };

/** A type style at the chosen size: font and line height scaled, rounded to whole points. */
export function scaled<T extends { fontSize?: number; lineHeight?: number }>(style: T, size: TextSize): T {
  const k = TEXT_SCALE[size];
  if (k === 1) return style;
  return {
    ...style,
    ...(style.fontSize !== undefined && { fontSize: Math.round(style.fontSize * k) }),
    ...(style.lineHeight !== undefined && { lineHeight: Math.round(style.lineHeight * k) }),
  };
}
