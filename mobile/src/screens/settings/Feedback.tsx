import { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { Button, Card, Field, IconButton, useDs } from '../../ds';
import { describeError } from '../../errors';
import { useSession } from '../../session';
import { MAX_PICTURES, pickPictures, type Picture } from './feedbackPictures';

/**
 * The Feedback page: words for whoever runs this server, sent to /api/v1/feedback, which adds who
 * sent them and passes them on to the todo app, with up to three pictures from the photo library (a
 * screenshot shows a UI problem better than words).
 */
export function Feedback({ onDone }: { onDone: () => void }) {
  const { colors, type } = useDs();
  const { client } = useSession();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pictures, setPictures] = useState<Picture[]>([]);

  const addPictures = async () => {
    setError(null);
    try {
      const picked = await pickPictures(MAX_PICTURES - pictures.length);
      setPictures((now) => [...now, ...picked.pictures].slice(0, MAX_PICTURES));
      if (picked.refused) setError(picked.refused);
    } catch {
      setError('The photo library could not be opened.');
    }
  };

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await client.sendFeedback(message.trim(), 'phone app', pictures);
      setSent(true);
    } catch (e: unknown) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      {sent ? (
        <View style={styles.stack}>
          <Text accessibilityLiveRegion="polite" style={[type.phoneBody, { color: colors.text }]}>Your feedback was sent.</Text>
          <Button variant="primary" onPress={onDone}>Done</Button>
        </View>
      ) : (
        <View style={styles.stack}>
          <Field
            label="Your feedback"
            hint="What works, what doesn't, what you'd like. It reaches whoever runs this server."
            multiline
            autoFocus
            maxLength={5000}
            value={message}
            onChangeText={setMessage}
            error={error}
            style={styles.box}
          />
          {pictures.length > 0 && (
            <View style={styles.pictures} accessibilityLabel="Pictures">
              {pictures.map((p, i) => (
                <View key={p.uri} style={styles.picture}>
                  <Image source={{ uri: p.uri }} accessibilityLabel={`Picture ${i + 1}`} style={[styles.thumb, { borderColor: colors.line }]} />
                  <IconButton icon="close" label={`Remove picture ${i + 1}`} onPress={() => setPictures((now) => now.filter((x) => x !== p))} />
                </View>
              ))}
            </View>
          )}
          {pictures.length < MAX_PICTURES && (
            <Button icon="plus" disabled={busy} onPress={() => void addPictures()}>{pictures.length ? 'Add another picture' : 'Add a picture'}</Button>
          )}
          <Text style={[type.phoneSmall, { color: colors.textMuted }]}>Up to {MAX_PICTURES} pictures, such as a screenshot of what looks wrong.</Text>
          <Button variant="primary" disabled={busy || message.trim() === ''} onPress={() => void send()}>Send</Button>
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 14 },
  box: { minHeight: 160 },
  pictures: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  picture: { alignItems: 'center', gap: 4 },
  thumb: { width: 88, height: 88, borderRadius: 10, borderWidth: 1 },
});
