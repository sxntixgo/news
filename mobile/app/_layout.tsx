import { Stack } from 'expo-router';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { SessionGate } from '../src/SessionGate';
import { Shell } from '../src/shell/Shell';

export { CrashScreen as ErrorBoundary } from '../src/shell/CrashScreen';

export default function RootLayout() {
  return (
    <GestureHandlerRootView>
      <SessionGate>
        <Shell>
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="article/[id]" options={{ presentation: 'modal' }} />
          </Stack>
        </Shell>
      </SessionGate>
    </GestureHandlerRootView>
  );
}
