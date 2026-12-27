import { useRouter, type Href } from 'expo-router';
import { createContext, useContext, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon } from '../daylight/Icon';
import { Button, IconButton } from './controls';
import { Loading, Note } from './feedback';
import { cardShadow, useDs, useLayout } from './theme';

/** The white floating card everything sits on. */
export function Card({ children, style, label }: { children?: ReactNode; style?: StyleProp<ViewStyle>; label?: string }) {
  const ds = useDs();
  return (
    <View accessibilityLabel={label} style={[styles.card, { backgroundColor: ds.colors.surface, borderRadius: ds.radius.card }, cardShadow(ds), style]}>
      {children}
    </View>
  );
}

/** Opens the sidebar, where it is not on screen: an iPad in portrait. */
export const MenuContext = createContext<(() => void) | null>(null);

/** A page's title, with the way back to the page before it. */
export function PageHead({ title, note, count, back, lead, onTitlePress, titleHint, children }: { title: string; note?: string; count?: number | null; lead?: ReactNode; back?: { label: string; href: Href }; /** The title as a button (the list's title opens the feeds). */ onTitlePress?: () => void; titleHint?: string; children?: ReactNode }) {
  const { colors, type } = useDs();
  const router = useRouter();
  const openMenu = useContext(MenuContext);
  return (
    <View>
      {back && (
        <Pressable accessibilityRole="button" accessibilityLabel={`Back to ${back.label}`} onPress={() => router.dismissTo(back.href)} style={styles.back}>
          <Icon name="back" color={colors.accentText} size={20} />
          <Text style={[type.phoneLabel, { color: colors.accentText }]}>{back.label}</Text>
        </Pressable>
      )}
      <View style={styles.head}>
        {openMenu && !back && <IconButton icon="sidebar-show" label="Show sidebar" onPress={openMenu} />}
        {lead}
        <Pressable disabled={!onTitlePress} onPress={onTitlePress} accessible={!!onTitlePress} accessibilityRole={onTitlePress ? 'button' : undefined}
                   accessibilityLabel={onTitlePress ? (count ? `${title}, ${count}` : title) : undefined} accessibilityHint={titleHint}
                   style={({ pressed }) => [styles.headText, pressed && { opacity: 0.6 }]}>
          <Text accessibilityRole="header" numberOfLines={2} style={[type.phoneTitle, { color: colors.text }]}>
            {title}
            {!!count && <Text style={[type.phoneBody, { color: colors.textMuted }]}>{`  ${count}`}</Text>}
          </Text>
          {!!note && <Text style={[type.phoneSmall, { color: colors.textMuted }]}>{note}</Text>}
        </Pressable>
        {children}
      </View>
    </View>
  );
}

/** A page's scrolling column. */
export function Page({ children }: { children: ReactNode }) {
  const { top, bottom } = useLayout();
  return (
    <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
                contentContainerStyle={[styles.page, { paddingTop: top + 8, paddingBottom: bottom + 24 }]}>
      {children}
    </ScrollView>
  );
}

/** A card with a title, and the three things that can happen while its content is not there yet. */
export function Panel({ title, sub, loading, error, onRetry, children }: {
  title: string;
  sub?: ReactNode;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  children?: ReactNode;
}) {
  const { colors, type } = useDs();
  return (
    <Card>
      <Text accessibilityRole="header" style={[type.phoneSection, { color: colors.text }]}>{title}</Text>
      {sub ? <Text style={[type.phoneSmall, styles.sub, { color: colors.textMuted }]}>{sub}</Text> : null}
      {error && loading ? (
        <Note tone="error" action={onRetry && <Button onPress={onRetry}>Try again</Button>}>{error}</Note>
      ) : loading ? <Loading /> : children}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { paddingHorizontal: 18, paddingVertical: 14 },
  back: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 4, minHeight: 44, paddingRight: 12, marginLeft: -4 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 },
  headText: { flex: 1, paddingHorizontal: 4 },
  page: { width: '100%', maxWidth: 752, alignSelf: 'center', paddingHorizontal: 16, gap: 14 },
  sub: { marginTop: 2, marginBottom: 4 },
});
