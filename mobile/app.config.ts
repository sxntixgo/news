import type { ExpoConfig } from 'expo/config';

// Replaces app.json (same values). Only two things move to the environment at
// build time, because this repository is public: the bundle identifier and the
// Apple team. No personal identifiers are ever committed.
//
// Everything in the ios block must stay compatible with a free Apple ID
// ("Personal Team"): no Associated Domains / Universal Links, no push
// notifications, no App Groups, no iCloud — scripts/ios-device.sh checks the
// generated project and refuses to build paid-only capabilities otherwise.
//
// The helpers are exported for tests (src/__tests__/appconfig.test.ts), but
// nothing may import this file at runtime: Expo transpiles app.config.ts on its
// own, without registering sibling modules — so it must stay self-contained.

/** Used when IOS_BUNDLE_ID is unset, so CI, tests and `expo start` need no env. */
export const DEFAULT_IOS_BUNDLE_ID = 'com.betternews.mobile';

type Env = Record<string, string | undefined>;

function trimmed(value: string | undefined): string {
  return (value ?? '').trim();
}

/** The app's identity on the device; reruns must keep it to update in place. */
export function iosBundleIdentifier(env: Env): string {
  return trimmed(env.IOS_BUNDLE_ID) || DEFAULT_IOS_BUNDLE_ID;
}

/**
 * Undefined unless APPLE_TEAM_ID is set: with a free Apple ID there may be only
 * one team, and omitting the key lets automatic signing pick the Personal
 * Team. An empty string here would break that instead.
 */
export function appleTeamId(env: Env): string | undefined {
  return trimmed(env.APPLE_TEAM_ID) || undefined;
}

const team = appleTeamId(process.env);

const config: ExpoConfig = {
  name: 'Better News',
  slug: 'better-news',
  scheme: 'betternews',
  version: '1.0.0',
  // iPhone only: the iPad turns freely (see infoPlist below).
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    supportsTablet: true,
    icon: { light: './assets/icon.png', dark: './assets/icon-dark.png', tinted: './assets/icon-tinted.png' },
    bundleIdentifier: iosBundleIdentifier(process.env),
    ...(team ? { appleTeamId: team } : {}),
    infoPlist: {
      'UISupportedInterfaceOrientations~ipad': [
        'UIInterfaceOrientationPortrait',
        'UIInterfaceOrientationPortraitUpsideDown',
        'UIInterfaceOrientationLandscapeLeft',
        'UIInterfaceOrientationLandscapeRight',
      ],
      NSAppTransportSecurity: {
        NSAllowsLocalNetworking: true,
      },
    },
  },
  android: {
    package: 'com.betternews.mobile',
    adaptiveIcon: {
      backgroundColor: '#E6F4FE',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
  },
  web: {
    favicon: './assets/favicon.png',
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-status-bar',
    // Feedback takes pictures from the photo library only: no camera, no microphone.
    ['expo-image-picker', { photosPermission: 'Better News adds the pictures you choose to your feedback.', cameraPermission: false, microphonePermission: false }],
  ],
};

export default config;
