import { Redirect, useRouter } from 'expo-router';
import { StyleSheet } from 'react-native';

import { FeedTree, KeptRows, NavRow } from '../components/FeedTree';
import { Button, Card, Page, PageHead, useDs, useLayout } from '../ds';
import { useNews } from '../news';

/** The feeds, what was kept, and the other pages: what an iPad has in its sidebar. */
export function FeedsScreen() {
  const { colors } = useDs();
  const router = useRouter();
  const { phone } = useLayout();
  const { admin, feeds, selection, choose } = useNews();
  if (!phone) return <Redirect href="/" />;
  return (
    <Page>
      <PageHead title="Feeds">{admin && <Button onPress={() => router.push('/feeds/settings/feeds')} style={{ backgroundColor: colors.surface }} label="Edit feeds">Edit</Button>}</PageHead>
      <Card style={styles.nav}><FeedTree feeds={feeds} base={selection.base} onSelect={choose} /></Card>
      <Card style={styles.nav}><KeptRows feeds={feeds} base={selection.base} onSelect={choose} /></Card>
      <Card style={styles.nav}>
        {admin && <NavRow icon="bars" label="Your stats" onPress={() => router.push('/feeds/stats')} />}
        <NavRow icon="settings" label="Settings" onPress={() => router.push('/feeds/settings')} />
      </Card>
    </Page>
  );
}

const styles = StyleSheet.create({ nav: { paddingHorizontal: 8, paddingVertical: 8 } });
