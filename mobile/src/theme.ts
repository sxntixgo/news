import { Platform, useColorScheme } from 'react-native';

import { usePreferences } from './preferences';

/**
 * The phone mirror of the web design system (`web/src/index.css`). Token names
 * are camelCase of the CSS names (`--color-ink-secondary` → `inkSecondary`) and
 * the values must match — `theme.test.ts` compares both palettes against that
 * file on every run, so a web colour change fails here until the phone follows.
 */
export interface AppColors {
  bg: string;
  surface: string;
  /** The focused/pressed rung of the surface scale (`--color-surface-2`). */
  surface2: string;

  ink: string;
  inkSecondary: string;
  inkBody: string;
  inkMuted: string;
  inkMeta: string;
  inkFaint: string;

  hairline: string;
  /** The stronger rule — field borders and drawer-group separation. */
  hairlineStrong: string;

  accent: string;
  /** Ink for text or spinners sitting on `accent`. */
  onAccent: string;
  goldStrong: string;
  goldSoft: string;

  saved: string;
  focus: string;

  /** The knob of a switch and the selected cell of a segmented control. */
  segmentSelected: string;
  /** The track of an untouched switch — one step lighter than `hairlineStrong`. */
  toggleOff: string;
  /** The pill behind a segmented control (`--color-track-2`). */
  track2: string;

  danger: string;
  dangerSurface: string;

  offlineSurface: string;
  offlineInk: string;

  /** The one-at-a-time shell — dark in both themes, like the web's. */
  shellStory: string;
  /** The card inside that shell (`--color-surface-story`). */
  surfaceStory: string;
  /** Muted ink measured against a permanently-dark ground, not the theme's. */
  placeholderLabel: string;
  /** The score pill's own pair — retained only by the one-at-a-time card. */
  goldPillSurface: string;
  goldPillInk: string;
}

export const lightColors: AppColors = {
  bg: '#faf9f7',
  surface: '#f4f2ec',
  surface2: '#ece8de',

  ink: '#16160f',
  inkSecondary: '#4c4740',
  inkBody: '#767167',
  inkMuted: '#6f6a61',
  inkMeta: '#736c63',
  inkFaint: '#746c60',

  hairline: '#e8e3d9',
  hairlineStrong: '#ddd7cb',

  accent: '#85692d',
  onAccent: '#fdfbf5',
  goldStrong: '#4a3a12',
  goldSoft: '#766a4b',

  saved: '#85692d',
  focus: '#85692d',

  segmentSelected: '#ffffff',
  toggleOff: '#e6e1d6',
  track2: '#f0ede6',

  danger: '#8a3a2a',
  dangerSurface: '#f7ecea',

  offlineSurface: '#7d4e00',
  offlineInk: '#fdfbf5',

  shellStory: '#16160f',
  surfaceStory: '#faf8f3',
  placeholderLabel: '#a8a094',
  goldPillSurface: '#f0e7d2',
  goldPillInk: '#7d6224',
};

export const darkColors: AppColors = {
  bg: '#141310',
  surface: '#1b1a15',
  surface2: '#242219',

  ink: '#f4f1e9',
  inkSecondary: '#cec8ba',
  inkBody: '#918a7d',
  inkMuted: '#8d877a',
  inkMeta: '#8d877a',
  inkFaint: '#8b8372',

  hairline: '#26241d',
  hairlineStrong: '#2e2b23',

  accent: '#c8a34e',
  onAccent: '#1a1509',
  goldStrong: '#e8dcbd',
  goldSoft: '#928968',

  saved: '#c8a34e',
  focus: '#c8a34e',

  segmentSelected: '#332f26',
  toggleOff: '#2e2b23',
  track2: '#211f19',

  danger: '#d9604a',
  dangerSurface: '#2a1410',

  offlineSurface: '#5a4310',
  offlineInk: '#f4f1e9',

  shellStory: '#0f0e0b',
  surfaceStory: '#1b1a15',
  placeholderLabel: '#6d6659',
  goldPillSurface: '#3a3323',
  goldPillInk: '#e8dcbd',
};

/** The scheme the reader is actually seeing: their choice, or the system's under Auto. */
export function useScheme(): 'light' | 'dark' {
  const system = useColorScheme();
  const { theme } = usePreferences();
  return theme === 'system' ? (system === 'dark' ? 'dark' : 'light') : theme;
}

/** The palette for the current scheme. */
export function useColors(): AppColors {
  return useScheme() === 'dark' ? darkColors : lightColors;
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;

export const radius = { sm: 4, md: 8, pill: 999, story: 20 } as const;

export const font = {
  /** List headline — the web `.article-title` size. */
  title: 16,
  /** Reader headline: the list one a step up (web reading.spec relationship). */
  readerTitle: 18,
  body: 15,
  small: 13,
  tiny: 11,
  /** Headlines and wordmarks only. Georgia is the web stack's fallback serif
   *  and ships on iOS; elsewhere there is no dependable serif name, so those
   *  platforms keep the system font. */
  serif: Platform.select({ ios: 'Georgia' }) as string | undefined,
} as const;
