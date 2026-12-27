import { useColorScheme, useWindowDimensions, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { theme, type Theme } from '../daylight/theme.native';
import { scaled, usePreferences } from '../preferences';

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

/** The type of what is read — list titles, the reader's headline and text — at the reader's Text size. */
export function useReadingType() {
  const { type } = useDs();
  const { textSize } = usePreferences();
  return {
    listTitle: scaled(type.titleItem, textSize),
    headline: scaled(type.phoneTitle, textSize),
    reading: scaled(type.reading, textSize),
  };
}

/** Cards float: a soft shadow in light; in dark the lighter surface does the work. */
export const cardShadow = ({ mode }: Theme): ViewStyle =>
  mode === 'dark' ? {} : { shadowColor: '#233250', shadowOpacity: 0.1, shadowRadius: 12, shadowOffset: { width: 0, height: 5 } };

/** For what lies over the content, such as a message. */
export const floatShadow = ({ mode, colors }: Theme): ViewStyle =>
  mode === 'dark'
    ? { borderWidth: 1, borderColor: colors.line }
    : { shadowColor: '#233250', shadowOpacity: 0.22, shadowRadius: 16, shadowOffset: { width: 0, height: 8 } };

/** The tint of the system's own controls, such as the tab bar. */
export const tintOf = ({ mode, colors }: Theme) => (mode === 'dark' ? colors.accentText : colors.accentFill);

/** Below this width the app is one column with the tab bar, on an iPad in Split View too. */
const TWO_COLUMNS = 700;
const SIDEBAR = 1000;
/**
 * Room for the system tab bar above the home indicator: iOS 26's floating bar is 62pt with a
 * gap under it, so the last row of a page (Read, at the end of Feeds) scrolls clear of it.
 */
export const TAB_BAR = 64;

/** Which of the three layouts this window has, and what the system covers of it. */
export function useLayout() {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const phone = width < TWO_COLUMNS;
  return {
    phone,
    /** The sidebar stays open: an iPad in landscape. */
    sidebar: width >= SIDEBAR && width > height,
    width,
    top: insets.top,
    bottom: insets.bottom + (phone ? TAB_BAR : 0),
  };
}
