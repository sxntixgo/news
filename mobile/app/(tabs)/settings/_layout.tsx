import { Stack } from 'expo-router';

/** Opened on a page inside, there is still the list of settings to go back to. */
export const unstable_settings = { anchor: 'index' };

export default function SettingsStack() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
