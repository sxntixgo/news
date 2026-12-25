import { usePathname, useRouter, type Href } from 'expo-router';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { cardShadow, useDs } from '../ds';
import type { BaseSelection } from '../listFilter';
import { useNews } from '../news';
import { FeedTree, KeptRows, NavRow } from '../components/FeedTree';

/** The iPad's navigation: the feeds, what was kept, and the other pages. */
export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const ds = useDs();
  const { colors, radius, type } = ds;
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const path = usePathname();
  const { admin, feeds, selection, choose } = useNews();
  const current = path === '/' ? selection.base : null;
  const onSelect = (base: BaseSelection) => { onNavigate?.(); choose(base); };
  // In place of the page: the sidebar leaves no trail of its own.
  const go = (href: Href) => () => { onNavigate?.(); router.dismissTo(href); };
  const line = <View style={[styles.line, { backgroundColor: colors.line }]} />;
  return (
    <View testID="sidebar" style={[styles.panel, cardShadow(ds), { marginTop: insets.top + 8, marginBottom: Math.max(insets.bottom, 16), backgroundColor: colors.surface, borderRadius: radius.card }]}>
      <View style={styles.app}>
        <Image source={require('../../assets/mark.png')} style={styles.mark} accessible={false} />
        <Text accessibilityRole="header" style={[type.titleItem, { color: colors.text, fontWeight: '700' }]}>Better News</Text>
      </View>
      <ScrollView>
        <FeedTree feeds={feeds} base={current} onSelect={onSelect} />
        {line}
        <KeptRows feeds={feeds} base={current} onSelect={onSelect} />
      </ScrollView>
      {line}
      <NavRow icon="cards" label="One at a time" selected={path === '/one'} onPress={go('/one')} />
      {admin && <NavRow icon="bars" label="Your stats" selected={path === '/feeds/stats'} onPress={go('/feeds/stats')} />}
      <NavRow icon="settings" label="Settings" selected={path.startsWith('/feeds/settings')} onPress={go('/feeds/settings')} />
    </View>
  );
}

/** The sidebar over the page, for portrait: a tap beside it closes it. */
export function SidebarPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { colors } = useDs();
  if (!open) return null;
  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose} supportedOrientations={['portrait', 'portrait-upside-down', 'landscape']}>
      <View style={styles.over} accessibilityViewIsModal onAccessibilityEscape={onClose}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close sidebar" onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]} />
        <Sidebar onNavigate={onClose} />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  panel: { width: 272, marginLeft: 16, padding: 12, zIndex: 1 },
  over: { flex: 1, flexDirection: 'row' },
  app: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 8, paddingBottom: 12, paddingTop: 4 },
  mark: { width: 36, height: 36, borderRadius: 10 },
  line: { height: StyleSheet.hairlineWidth, marginVertical: 8, marginHorizontal: 12 },
});
