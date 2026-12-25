import { useLocalSearchParams, useRouter } from 'expo-router';

import { Reader } from '../components/Reader';

/** An article as a sheet over the page it was opened from. */
export function ArticleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  return <Reader sheet articleId={Number(id)} onClose={() => (router.canGoBack() ? router.back() : router.replace('/'))} />;
}
