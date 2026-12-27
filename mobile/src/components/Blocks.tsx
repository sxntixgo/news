import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Block, BlockGroup } from '@shared/api';

import { plural } from '../article';
import { Icon, useDs, useReadingType } from '../ds';

function BlockView({ block }: { block: Block }) {
  const { colors, radius, type } = useDs();
  const prose = [useReadingType().reading, { color: colors.text }];
  switch (block.type) {
    case 'p':
      return <Text selectable style={prose}>{block.text}</Text>;
    case 'ul':
      return (
        <View style={styles.list}>
          {block.items.map((item, i) => (
            <View key={i} style={styles.item}>
              <Text style={[prose, { color: colors.textMuted }]}>{'•'}</Text>
              <Text selectable style={[prose, styles.grow]}>{item}</Text>
            </View>
          ))}
        </View>
      );
    case 'embed': {
      // A link, never the real thing: the app must not load a third party's scripts.
      const name = block.platform === 'twitter' ? 'X' : 'Instagram';
      return (
        <Pressable onPress={() => void Linking.openURL(block.url)} accessibilityRole="link" accessibilityLabel={`Open on ${name}`}
                   style={[styles.embed, { backgroundColor: colors.raised, borderRadius: radius.control }]}>
          <View style={styles.grow}>
            <Text style={[type.phoneLabel, { color: colors.text }]}>{`Open on ${name}`}</Text>
            <Text numberOfLines={2} style={[type.phoneSmall, { color: colors.textMuted }]}>{block.url.replace(/^https?:\/\//, '')}</Text>
          </View>
          <Icon name="open" color={colors.textMuted} size={20} />
        </Pressable>
      );
    }
  }
}

/** What the server took for padding: folded, never dropped, so a wrong guess is one tap away. */
function PaddingGroup({ group }: { group: BlockGroup }) {
  const { colors, radius, type } = useDs();
  const [open, setOpen] = useState(false);
  const label = group.label ?? 'More from this page';
  return (
    <View style={[styles.padding, { backgroundColor: colors.raised, borderRadius: radius.control }]}>
      <Pressable onPress={() => setOpen((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={label} style={styles.paddingHead}>
        <View style={styles.grow}>
          <Text style={[type.phoneLabel, { color: colors.text }]}>{label}</Text>
          <Text style={[type.phoneSmall, { color: colors.textMuted }]}>{plural(group.blocks.length, 'paragraph')}</Text>
        </View>
        <Icon name={open ? 'down' : 'right'} color={colors.textMuted} size={20} />
      </Pressable>
      {open && <View style={styles.paddingBody}>{group.blocks.map((b, i) => <BlockView key={i} block={b} />)}</View>}
    </View>
  );
}

/** The body, exactly as the server classified it. Nothing is parsed again here. */
export function Blocks({ groups }: { groups: BlockGroup[] }) {
  return (
    <View style={styles.body}>
      {groups.map((g, i) => (g.aside === null ? g.blocks.map((b, j) => <BlockView key={`${i}-${j}`} block={b} />) : <PaddingGroup key={i} group={g} />))}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 18 },
  grow: { flex: 1 },
  list: { gap: 8 },
  item: { flexDirection: 'row', gap: 10 },
  embed: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  padding: { paddingHorizontal: 14 },
  paddingHead: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 8 },
  paddingBody: { gap: 14, paddingBottom: 14 },
});
