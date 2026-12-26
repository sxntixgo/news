import { Redirect, useRouter } from 'expo-router';
import { StyleSheet } from 'react-native';

import { FeedTree, KeptRows } from '../components/FeedTree';
import { Button, Card, Page, PageHead, useDs, useLayout } from '../ds';
import { useNews } from '../news';

/** The feeds, and what was kept. An iPad has it in its sidebar. */
export function FeedsScreen() {
  const { colors } = useDs();
  const router = useRouter();
  const { phone } = useLayout();
  const { admin, feeds, selection, choose } = useNews();
  if (!phone) return <Redirect href="/" />;
  return (
    <Page>
      <PageHead title="Feeds">{admin && <Button onPress={() => router.push('/settings/feeds')} style={{ backgroundColor: colors.surface }}>Edit feeds</Button>}</PageHead>
      <Card style={styles.nav}><FeedTree feeds={feeds} base={selection.base} onSelect={choose} /></Card>
      <Card style={styles.nav}><KeptRows feeds={feeds} base={selection.base} onSelect={choose} /></Card>
    </Page>
  );
}

const styles = StyleSheet.create({ nav: { paddingHorizontal: 8, paddingVertical: 8 } });
