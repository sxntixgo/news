/**
 * The display preferences — the web reader's four localStorage settings plus
 * the photo side it also stores — and the card rules they produce.
 *
 * Two things are worth pinning here rather than trusting to a screenshot: that
 * a stored value is accepted only when it is one of the words the web module
 * accepts (so an old install, or anything else that wrote something odd into
 * the store, falls back to the same default the reader sees in the browser),
 * and that the card follows those preferences exactly the way `App.css` says it
 * does at phone width — compact drops the summary and tightens the row by one
 * pixel and changes nothing else, photos off removes the image rather than its
 * source, photo side moves it, tags stay hidden until asked for.
 *
 * Component rendering is not available under jest-expo with React 19 (see
 * `__tests__/logic.test.ts`), so what follows tests the decisions the components
 * make — and a scan at the bottom keeps what they render free of emoji.
 */

// The mobile tsconfig deliberately types only `jest` (no @types/node), so this
// file declares the few Node pieces it needs and pulls them through Jest itself.
declare const __dirname: string;

const fs = jest.requireActual('fs') as {
  readdirSync(dir: string, opts: { recursive: true, encoding: 'utf8' }): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
};
const path = jest.requireActual('path') as { join(...parts: string[]): string };

import * as SecureStore from 'expo-secure-store';

import {
  cardLayout,
  DEFAULT_PREFERENCES,
  getPreferences,
  hydratePreferences,
  parseStored,
  PREFERENCE_KEYS,
  readPreferences,
  setPreference,
  subscribePreferences,
} from './preferences';

/** Write the store the way a previous install would have, junk included. */
async function stored(values: Record<string, string>): Promise<void> {
  for (const [key, value] of Object.entries(values)) {
    await SecureStore.setItemAsync(key, value);
  }
  await hydratePreferences();
}

beforeEach(async () => {
  for (const key of PREFERENCE_KEYS) {
    await SecureStore.deleteItemAsync(key);
  }
  await hydratePreferences();
});

describe('stored words', () => {
  it('accepts only the words the web module accepts', () => {
    expect(parseStored('dark', ['light', 'dark', 'system'], 'system')).toBe('dark');
    expect(parseStored('compact', ['comfortable', 'compact'], 'comfortable')).toBe('compact');
    expect(parseStored('left', ['left', 'right'], 'right')).toBe('left');
  });

  it('falls back for anything else', () => {
    // `auto` is the word the Settings UI shows for system, and not the stored
    // one; a hand-edited or future value must resolve to the default, not to a
    // theme with no palette.
    expect(parseStored('auto', ['light', 'dark', 'system'], 'system')).toBe('system');
    expect(parseStored(null, ['on', 'off'], 'on')).toBe('on');
    expect(parseStored('', ['on', 'off'], 'on')).toBe('on');
    expect(parseStored(7, ['on', 'off'], 'on')).toBe('on');
  });

  it('defaults to what the web defaults to', () => {
    // theme system (the OS wins until you say otherwise), comfortable density,
    // photos on, photo on the right. `tags` is the one that reads backwards
    // next to the others: the web default is off.
    expect(DEFAULT_PREFERENCES).toEqual({
      theme: 'system',
      density: 'comfortable',
      photos: 'on',
      photoSide: 'right',
      tags: 'off',
    });
  });
});

describe('the store as the source of truth', () => {
  it('reads back every preference', async () => {
    await stored({ theme: 'dark', density: 'compact', photos: 'off' });
    expect(await readPreferences()).toEqual({
      theme: 'dark',
      density: 'compact',
      photos: 'off',
      photoSide: 'right',
      tags: 'off',
    });
  });

  it('keeps what the reader chose and repairs what it did not write', async () => {
    await stored({ theme: 'light', tags: 'sometimes' });
    expect(await readPreferences()).toMatchObject({ theme: 'light', tags: 'off' });
  });

  it('publishes what it read, which is what the hook returns', async () => {
    await stored({ density: 'compact' });
    expect(getPreferences().density).toBe('compact');
  });

  it('notifies subscribers when one preference changes', async () => {
    const seen: string[] = [];
    const unsubscribe = subscribePreferences(() => seen.push(getPreferences().theme));
    setPreference('theme', 'dark');
    expect(getPreferences().theme).toBe('dark');
    expect(seen).toEqual(['dark']);
    // Writing it again is a no-op: a re-render for an unchanged value would
    // repaint the whole list off a drawer toggle.
    setPreference('theme', 'dark');
    expect(seen).toEqual(['dark']);
    unsubscribe();
  });

  it('leaves the others alone when one changes', async () => {
    await stored({ theme: 'dark', photos: 'off' });
    setPreference('tags', 'on');
    expect(getPreferences()).toEqual({
      theme: 'dark',
      density: 'comfortable',
      photos: 'off',
      photoSide: 'right',
      tags: 'on',
    });
  });

  it('survives a store that throws', async () => {
    // `theme.ts` on the web guards its loader for exactly this reason: the read
    // happens during render, so a throw there puts nothing on the screen.
    const broken = SecureStore.getItemAsync as (k: string) => Promise<string | null>;
    (SecureStore as unknown as { getItemAsync: unknown }).getItemAsync = () =>
      Promise.reject(new Error('unavailable'));
    expect(await readPreferences()).toEqual(DEFAULT_PREFERENCES);
    (SecureStore as unknown as { getItemAsync: unknown }).getItemAsync = broken;
  });
});

describe('card layout at phone width', () => {
  it('is the web card: headline beside a floated photo, one meta line', () => {
    const layout = cardLayout(DEFAULT_PREFERENCES);
    // `.article-title { font-size: 15px; line-height: 1.4 }` → 21.
    expect(layout).toMatchObject({ titleSize: 15, titleLineHeight: 21 });
    // `.article-summary { margin-top: 4px; font-size: 13px; line-height: 1.55 }`
    expect(layout).toMatchObject({ summarySize: 13, summaryLineHeight: 20, summaryGap: 4 });
    // 76px square, and the 16px that is the float's gutter — which becomes the
    // gap of the flex row that stands in for the float on a phone.
    expect(layout).toMatchObject({ thumb: 76, photoGap: 16 });
    expect(layout.photoOnLeft).toBe(false);
    expect(layout.showPhoto).toBe(true);
    expect(layout.showSummary).toBe(true);
    // `.article-meta { font-size: 11px; letter-spacing: .04em }` → 0.44px.
    expect(layout).toMatchObject({ metaSize: 11, metaLetterSpacing: 0.44 });
    // `.article-actions { gap: 18px }`, its buttons `font-size: 12px`.
    expect(layout).toMatchObject({ actionGap: 18, actionSize: 12 });
    expect(layout.showTag).toBe(false);
  });

  it('compact drops the summary and takes 1px off the row — nothing else', () => {
    // `[data-density='compact'] .article-summary { display: none }` and
    // `[data-density='compact'] .article-row { padding: 4px 0 }`. The web
    // changes no type at all, so neither does this.
    const comfortable = cardLayout(DEFAULT_PREFERENCES);
    const compact = cardLayout({ ...DEFAULT_PREFERENCES, density: 'compact' });
    expect(compact.showSummary).toBe(false);
    expect(compact.rowPaddingY).toBe(4);
    expect(comfortable.rowPaddingY).toBe(5);

    expect(compact.titleSize).toBe(comfortable.titleSize);
    expect(compact.metaSize).toBe(comfortable.metaSize);
    expect(compact.photoGap).toBe(comfortable.photoGap);
    // The rhythm the 3:1 separation ratio is measured against is unchanged.
    expect(compact.innerGap).toBe(5);
    expect(compact.listGap).toBe(7);
  });

  it('photos off removes the image, not just its source', () => {
    const layout = cardLayout({ ...DEFAULT_PREFERENCES, photos: 'off' });
    expect(layout.showPhoto).toBe(false);
    // A story with no photo and one with it hidden have to look identical, so
    // nothing else may move.
    expect(layout.titleSize).toBe(15);
    expect(layout.photoGap).toBe(16);
  });

  it('photo side left moves the image to the leading edge', () => {
    expect(cardLayout({ ...DEFAULT_PREFERENCES, photoSide: 'left' }).photoOnLeft).toBe(true);
  });

  it('tags on shows one plain topic, capped at 13 characters', () => {
    const layout = cardLayout({ ...DEFAULT_PREFERENCES, tags: 'on' });
    expect(layout.showTag).toBe(true);
    // `max-width: 13ch`. RN has no ch unit, so the cap travels as a character
    // count and the row truncates by it.
    expect(layout.tagMaxChars).toBe(13);
  });
});


describe('no emoji in components', () => {
  it('has no Extended_Pictographic character in any .tsx under src/', () => {
    // The web card says "Save", "Saved", "Up" and "Down". The phone said
    // a star and two thumbs, which VoiceOver reads as "thumbs up sign", that
    // differ in shape per device, and that cannot be styled. Words replaced
    // them; this keeps them out — add one to any component and this fails.
    const pictographic = /\p{Extended_Pictographic}/u;
    const files = fs
      .readdirSync(__dirname, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.tsx'))
      .map((name) => path.join(__dirname, name));

    expect(files.length).toBeGreaterThan(0);
    const offenders = files.filter((file) => pictographic.test(fs.readFileSync(file, 'utf8')));
    expect(offenders.map((f) => f.slice(__dirname.length + 1))).toEqual([]);
  });
});
