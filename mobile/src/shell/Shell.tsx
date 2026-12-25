import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import { useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { MenuContext, ToastProvider, Toasts, useDs, useLayout } from '../ds';
import { NewsProvider } from '../news';
import { Sidebar, SidebarPanel } from './Sidebar';

/** The signed-in app: the pages, with the sidebar beside them on an iPad. */
export function Shell({ children }: { children: ReactNode }) {
  const { colors, mode } = useDs();
  // What the navigators paint behind and between the pages.
  const theme = useMemo(() => {
    const base = mode === 'dark' ? DarkTheme : DefaultTheme;
    return { ...base, colors: { ...base.colors, background: colors.ground } };
  }, [mode, colors.ground]);
  const { phone, sidebar, bottom } = useLayout();
  const [menuOpen, setMenuOpen] = useState(false);
  const behindButton = !phone && !sidebar;
  return (
    <ToastProvider>
      <NewsProvider>
        <View style={[styles.app, { backgroundColor: colors.ground }]}>
          {sidebar && <Sidebar />}
          <MenuContext.Provider value={behindButton ? () => setMenuOpen(true) : null}>
            <View style={styles.main}>
              <ThemeProvider value={theme}>{children}</ThemeProvider>
              <Toasts bottom={bottom + 12} />
            </View>
          </MenuContext.Provider>
          <SidebarPanel open={menuOpen && behindButton} onClose={() => setMenuOpen(false)} />
        </View>
      </NewsProvider>
    </ToastProvider>
  );
}

const styles = StyleSheet.create({
  app: { flex: 1, flexDirection: 'row' },
  main: { flex: 1, minWidth: 0 },
});
