import { Stack } from 'expo-router';

/** Opened on a page inside, there is still the menu to go back to. */
export const unstable_settings = { anchor: 'index' };

export default function FeedsStack() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
