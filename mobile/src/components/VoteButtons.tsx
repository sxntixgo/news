import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import type { Article } from '@shared/api';

import { IconButton } from '../ds';
import type { ArticleActions } from '../hooks/useArticleActions';

/** Save, like and dislike. A vote is set, not toggled: pressing it again changes nothing. */
export function VoteButtons({ article, actions, round, style }: { article: Article; actions: ArticleActions; round?: boolean; style?: StyleProp<ViewStyle> }) {
  const { saved, opinion } = article.state;
  const vote = (kind: 'like' | 'dislike', on: boolean) => { if (!on) actions.run(article, kind); };
  return (
    <View style={[styles.row, style]}>
      <IconButton round={round} icon={saved ? 'save-full' : 'save'} label={saved ? 'Saved' : 'Save'} selected={saved} onPress={() => actions.run(article, 'save')} />
      <IconButton round={round} icon={opinion === 'liked' ? 'up-full' : 'up'} label="Like" selected={opinion === 'liked'} onPress={() => vote('like', opinion === 'liked')} />
      <IconButton round={round} icon={opinion === 'disliked' ? 'up-full' : 'up'} turned label="Dislike" selected={opinion === 'disliked'} onPress={() => vote('dislike', opinion === 'disliked')} />
    </View>
  );
}

const styles = StyleSheet.create({ row: { flexDirection: 'row', alignItems: 'center' } });
