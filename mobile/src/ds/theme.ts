import { useColorScheme, type ViewStyle } from 'react-native';

import { theme, type Theme } from '../daylight/theme.native';
import { usePreferences } from '../preferences';

/** Light or dark: the reader's choice in View settings, else the phone's. */
export function useScheme(): 'light' | 'dark' {
  const system = useColorScheme();
  const { theme: chosen } = usePreferences();
  if (chosen !== 'system') return chosen;
  return system === 'dark' ? 'dark' : 'light';
}

/** The Daylight colours, type and sizes for Better News. */
export function useDs(): Theme {
  return theme('news', useScheme());
}

/** Cards float: a soft shadow in light; in dark the lighter surface does the work. */
export const cardShadow = ({ mode }: Theme): ViewStyle =>
  mode === 'dark' ? {} : { shadowColor: '#233250', shadowOpacity: 0.1, shadowRadius: 12, shadowOffset: { width: 0, height: 5 } };

/** For what lies over the content, such as the phone bar. */
export const floatShadow = ({ mode, colors }: Theme): ViewStyle =>
  mode === 'dark'
    ? { borderWidth: 1, borderColor: colors.line }
    : { shadowColor: '#233250', shadowOpacity: 0.22, shadowRadius: 16, shadowOffset: { width: 0, height: 8 } };

/** Below this width the app is one column with the phone bar, on an iPad in Split View too. */
const TWO_COLUMNS = 700;
const SIDEBAR = 1000;

export interface Layout {
  phone: boolean;
  /** The sidebar stays open: an iPad in landscape. */
  sidebar: boolean;
}

export const layoutOf = (width: number, height: number): Layout => ({
  phone: width < TWO_COLUMNS,
  sidebar: width >= SIDEBAR && width > height,
});
