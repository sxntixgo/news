import { useLocalSearchParams, useRouter } from 'expo-router';

import { ReaderPager } from '../components/ReaderPager';

/** An article as a sheet over the page it was opened from. */
export function ArticleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  return <ReaderPager sheet articleId={Number(id)} onGo={(to) => router.setParams({ id: String(to) })} onClose={() => (router.canGoBack() ? router.back() : router.replace('/'))} />;
}
