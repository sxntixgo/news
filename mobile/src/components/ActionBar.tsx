import { useMemo } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Article } from '@shared/api';

import type { ActionKind, ArticleActions } from '../hooks/useArticleActions';
import type { AppColors } from '../theme';
import { space, useColors } from '../theme';

function ActionButton({
  article,
  actions,
  kind,
  label,
  active,
  done,
  activeColor,
}: {
  article: Article;
  actions: ArticleActions;
  kind: ActionKind;
  /** The word the web card shows in this state — `Saved`, not a filled star. */
  label: string;
  active: boolean;
  /** Web's `disabled`: an Up already cast cannot be cast twice. */
  done?: boolean;
  activeColor?: 'accent' | 'saved';
}) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const pending = actions.isPending(article.id, kind);
  return (
    <Pressable
      onPress={() => actions.run(article, kind)}
      disabled={pending || done}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled: Boolean(done), busy: pending }}
      accessibilityLabel={label}
      style={styles.button}
    >
      {pending ? (
        <ActivityIndicator size="small" color={c.inkFaint} />
      ) : (
        // A coloured word, never a pill: the web card has no pills either.
        <Text
          style={[
            styles.label,
            // `[aria-pressed='true']` is the only colour change the web card has:
            // a disabled action keeps it (`:disabled` sets the cursor and stops).
            active && (activeColor === 'saved' ? styles.labelSaved : styles.labelActive),
          ]}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}

/**
 * Save, like and dislike — the same three words the web card shows, driven by
 * the same three endpoints. `state` is whatever the API last said it was.
 */
export function ActionBar({
  article,
  actions,
  direction = 'row',
}: {
  article: Article;
  actions: ArticleActions;
  direction?: 'row' | 'column';
}) {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { saved, opinion } = article.state;
  return (
    <View style={[styles.bar, direction === 'column' && styles.barColumn]}>
      <ActionButton
        article={article}
        actions={actions}
        kind="save"
        label={saved ? 'Saved' : 'Save'}
        active={saved}
        activeColor="saved"
      />
      {/* The web disables the arrow that matches the current vote: a like is
          not withdrawn by liking again, it is reversed by disliking. */}
      <ActionButton
        article={article}
        actions={actions}
        kind="like"
        label="Up"
        active={opinion === 'liked'}
        done={opinion === 'liked'}
      />
      <ActionButton
        article={article}
        actions={actions}
        kind="dislike"
        label="Down"
        active={opinion === 'disliked'}
        done={opinion === 'disliked'}
      />
    </View>
  );
}

function makeStyles(c: AppColors) {
  return StyleSheet.create({
    // `.article-actions { gap: 18px }` at phone width.
    bar: { flexDirection: 'row', alignItems: 'center', gap: 18 },
    barColumn: { flexDirection: 'column', alignItems: 'flex-start', gap: space.sm },
    button: {
      // The web's actions carry a negative margin and 6px x 5px of padding, so
      // the words sit 18ch apart while still offering a tappable box.
      minHeight: 32,
      paddingHorizontal: 5,
      alignItems: 'center',
      justifyContent: 'center',
    },
    // `.article-actions { font-size: 12px }`, muted until pressed.
    label: { fontSize: 12, color: c.inkFaint },
    labelActive: { color: c.accent },
    labelSaved: { color: c.saved },
    labelDone: { opacity: 0.55 },
  });
}
