import { useCallback, useEffect, useState } from 'react';
import { Image, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Article, ArticleDetail } from '@shared/api';

import { factsOf, matchOf } from '../article';
import { Button, cardShadow, floatShadow, IconButton, Loading, Note, useDs, useReadingType } from '../ds';
import { describeError, isAuthFailure } from '../errors';
import { useArticleActions, type MergeArticle } from '../hooks/useArticleActions';
import { useNews } from '../news';
import { useSession } from '../session';
import { Blocks } from './Blocks';
import { VoteButtons } from './VoteButtons';

/** The score and where the story comes from. */
export function StoryFacts({ article, feedName }: { article: Article; feedName?: string }) {
  const { colors, radius, type } = useDs();
  const match = matchOf(article);
  return (
    <View style={styles.facts}>
      {match && (
        <View style={[styles.match, { backgroundColor: colors.accentSoft, borderRadius: radius.tag }]}>
          <Text style={[type.micro, { color: colors.accentText, fontWeight: '600' }]}>{match}</Text>
        </View>
      )}
      <Text style={[type.phoneSmall, styles.shrink, { color: colors.textMuted }]}>
        {[factsOf(article, feedName), article.reading_time && `${article.reading_time} min read`].filter(Boolean).join(', ')}
      </Text>
    </View>
  );
}

/** The article: a sheet on phones, beside the list on an iPad. */
export function Reader({ articleId, sheet, onClose, onPrevious, onNext }: {
  articleId: number;
  sheet?: boolean;
  onClose: () => void;
  /** To the articles beside it in the list; none at its ends. */
  onPrevious?: () => void;
  onNext?: () => void;
}) {
  const ds = useDs();
  const reading = useReadingType();
  const { colors, radius, type } = ds;
  const insets = useSafeAreaInsets();
  const { client } = useSession();
  const { list, found, feedName, merge: onArticleChanged } = useNews();
  // The same article in a list, when it is there: it has the newest votes and can be shown at once.
  const listed = [...list.articles, ...found.articles].find((a) => a.id === articleId);
  const [detail, setDetail] = useState<ArticleDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);

  // A change here has to reach the list too, or the row disagrees with what was just tapped.
  const merge = useCallback<MergeArticle>((id, patch) => {
    setDetail((d) => (d && d.id === id ? { ...d, ...patch } : d));
    onArticleChanged(id, patch);
  }, [onArticleChanged]);
  const actions = useArticleActions(client, merge);

  useEffect(() => {
    let alive = true;
    setError(null);
    client.article(articleId).then(
      (d) => {
        if (!alive) return;
        setDetail(d);
        // The server marks it read before it answers, so its state is already the new one.
        onArticleChanged(d.id, { state: d.state });
      },
      (e: unknown) => { if (alive && !isAuthFailure(e)) setError(describeError(e)); },
    );
    return () => { alive = false; };
  }, [client, articleId, tries, onArticleChanged]);

  const article = listed ?? detail;
  const photo = article?.thumbnail_url;
  const browser = article && <IconButton icon="open" label="Open in browser" floating={sheet} onPress={() => void Linking.openURL(article.url)} />;

  // VoiceOver takes the sideways swipe for itself, so the title offers the same.
  const steps = [...(onNext ? [{ name: 'next', label: 'Next article' }] : []), ...(onPrevious ? [{ name: 'previous', label: 'Previous article' }] : [])];

  const body = (
    <View style={styles.body}>
      {article && (
        <>
          <StoryFacts article={article} feedName={feedName(article)} />
          <Text accessibilityRole="header" selectable style={[reading.headline, { color: colors.text }]}
                accessibilityActions={steps} onAccessibilityAction={(e) => (e.nativeEvent.actionName === 'next' ? onNext : onPrevious)?.()}>{article.title}</Text>
        </>
      )}
      {actions.error && <Note tone="error" title="That did not work.">{actions.error}</Note>}
      {error && <Note tone="error" title="Could not load this article." action={<Button onPress={() => setTries((n) => n + 1)}>Try again</Button>}>{error}</Note>}
      {!detail && !error && <Loading rows={6} />}
      {detail && (
        <>
          {detail.original_title && <Text style={[type.phoneSmall, { color: colors.textMuted }]}>{`Originally: ${detail.original_title}`}</Text>}
          {detail.description ? <Text selectable style={[reading.reading, { color: colors.textMuted }]}>{detail.description}</Text> : null}
          {!sheet && photo && <Image source={{ uri: photo }} resizeMode="cover" accessibilityIgnoresInvertColors style={[styles.lead, { borderRadius: radius.control, backgroundColor: colors.raised }]} />}
          {detail.blocks.length > 0 ? <Blocks groups={detail.blocks} />
            : !detail.description && <Note action={<Button icon="open" onPress={() => void Linking.openURL(detail.url)}>Open in browser</Button>}>The full text is not available here.</Note>}
          {sheet && onNext && <Button onPress={onNext} style={styles.next}>Next article</Button>}
        </>
      )}
    </View>
  );

  if (sheet) {
    return (
      <View style={[styles.fill, { backgroundColor: colors.surface }]}>
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 96 }}>
          {photo && <Image source={{ uri: photo }} resizeMode="cover" accessibilityIgnoresInvertColors style={[styles.cover, { backgroundColor: colors.raised }]} />}
          <View style={[styles.sheet, { backgroundColor: colors.surface, borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card }, photo ? styles.overPhoto : styles.underButtons]}>{body}</View>
        </ScrollView>
        <View style={styles.top} pointerEvents="box-none">
          <View style={[floatShadow(ds), { borderRadius: radius.control }]}><IconButton icon="close" label="Close article" floating onPress={onClose} /></View>
          {browser && <View style={[floatShadow(ds), { borderRadius: radius.control }]}>{browser}</View>}
        </View>
        {article && (
          <View pointerEvents="box-none" style={[styles.rate, { bottom: Math.max(insets.bottom, 16) }]}>
            <VoteButtons round article={article} actions={actions} style={[styles.rateBar, floatShadow(ds), { backgroundColor: colors.surface, borderRadius: radius.round }]} />
          </View>
        )}
      </View>
    );
  }
  return (
    <View style={[styles.fill, styles.pane, cardShadow(ds), { backgroundColor: colors.surface, borderRadius: radius.card }]}>
      <View style={[styles.tools, { borderBottomColor: colors.line }]}>
        {article && <VoteButtons article={article} actions={actions} />}
        <View style={styles.fill} />
        <IconButton icon="back" label="Previous article" disabled={!onPrevious} onPress={() => onPrevious?.()} />
        <IconButton icon="right" label="Next article" disabled={!onNext} onPress={() => onNext?.()} />
        {browser}
        <IconButton icon="close" label="Close article" onPress={onClose} />
      </View>
      <ScrollView contentContainerStyle={styles.paneBody}>{body}</ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  shrink: { flexShrink: 1 },
  facts: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  match: { paddingHorizontal: 9, paddingVertical: 4 },
  body: { gap: 14 },
  next: { alignSelf: 'center', marginTop: 10 },
  lead: { width: '100%', aspectRatio: 16 / 9 },
  cover: { width: '100%', height: 260 },
  sheet: { paddingHorizontal: 22, paddingTop: 22 },
  overPhoto: { marginTop: -24 },
  underButtons: { paddingTop: 76 },
  top: { position: 'absolute', top: 16, left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between' },
  rate: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  rateBar: { gap: 8, padding: 6 },
  pane: { minWidth: 0 },
  tools: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  paneBody: { width: '100%', maxWidth: 680, alignSelf: 'center', paddingHorizontal: 28, paddingTop: 22, paddingBottom: 48 },
});
