import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button, Card, Field, useDs } from '../../ds';
import { describeError } from '../../errors';
import { useSession } from '../../session';

/**
 * The Feedback page: words for whoever runs this server, sent to /api/v1/feedback, which adds who
 * sent them and passes them on to the todo app. Words only here; the web dialog also takes screenshots.
 */
export function Feedback({ onDone }: { onDone: () => void }) {
  const { colors, type } = useDs();
  const { client } = useSession();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await client.sendFeedback(message.trim(), 'phone app');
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
          <Button variant="primary" disabled={busy || message.trim() === ''} onPress={() => void send()}>Send</Button>
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 14 },
  box: { minHeight: 160 },
});
