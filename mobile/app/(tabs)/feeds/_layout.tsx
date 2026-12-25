import { Stack } from 'expo-router';

/** Opened on a page inside, such as View settings, there is still the Feeds page to go back to. */
export const unstable_settings = { anchor: 'index' };

export default function FeedsStack() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
