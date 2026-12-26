# Better News — native client

Expo (React Native + TypeScript) reading client for the Better News API.

**It has never been run on a device.** It type-checks and Metro bundles it for
both platforms; every layout, touch target, gesture and the keychain storage are
unverified. Treat this as a reviewed scaffold, not a working app.

## Run it

```sh
npm install
npx expo start          # then press i / a, or scan the QR with Expo Go
npm run typecheck       # tsc, including ../shared
npm test                # the pure decision logic
```

The sign-in screen has three sections: the **server** (`news.example` is enough: names get
`https://`, addresses at home `http://`), single sign-on, and username and password. **Settings → Server**
changes the server later, which signs you out; the model server is **Settings → LLM server**.

Sign in with your **username and password**, with **single sign-on** when the
server has Authentik configured, or fall back to
pasting an **API token** — created in the web UI under **Profile → API tokens**,
shown once. SSO opens the system browser, comes back through the app's private
`betternews://auth` scheme with a one-time code, and exchanges it with a PKCE
verifier that never leaves the phone (`src/auth/`). Sign-out ends the server-side
session too, not just the local copy of the token. Authentik needs no extra redirect
URI: the server completes SSO and only then hands the app its code.

## Install on your iPhone (Release build, from your Mac)

`scripts/ios-device.sh` regenerates the native project (`expo prebuild`; `ios/`
is generated and gitignored, never committed), builds Release and installs onto
the connected phone with one command.

You need:

- a Mac with **Xcode** (installed and opened at least once) and CocoaPods
  (`brew install cocoapods`);
- an Apple ID — **free is enough**, no paid developer account; see the limits
  below;
- an iPhone with **Developer Mode** on (Settings → Privacy & Security →
  Developer Mode), plugged in by USB or on the same Wi-Fi as the Mac.

```sh
cd mobile
export IOS_BUNDLE_ID=com.example.news   # your own reverse-DNS id — keep it forever
scripts/ios-device.sh                   # add APPLE_TEAM_ID=ABCDE12345 only if you belong to several teams
```

The bundle id comes from the environment, never the repo (this repository is
public); `app.config.ts` reads it at build time. The app
asks on first launch for the server address and a sign-in (password, SSO or API
token), so no server env var is involved — but **the server must be https**: iOS
blocks plain-HTTP requests except on the local network.

**To update:** rerun the same command with the same `IOS_BUNDLE_ID`. It
reinstalls over the app and keeps its data; a different id installs a second,
separate app.

### With a free Apple ID (no paid developer account)

- The signature expires after **7 days** and the app stops opening. Rerun the
  script to reinstall — the data inside stays as long as `IOS_BUNDLE_ID` is
  unchanged.
- At most **3 sideloaded apps** at a time on one device with a personal team.
- Xcode may ask once to sign in with your Apple ID, and the phone may ask you
  to trust the app under Settings → General → VPN & Device Management before it
  will open.
- The config must stay free-account compatible: no Associated Domains /
  Universal Links, push notifications, App Groups or iCloud. The script refuses
  to build if the generated project asks for one, unless you have a paid team
  (`APPLE_PAID_TEAM=1`).

## Layout

```
app/                        the pages (expo-router): tabs, the article sheet, settings
app.config.ts               Expo config; bundle id and team from env (tested)
scripts/ios-device.sh       one command: Release build onto your iPhone
src/SessionGate.tsx         restores the session, signs in, signs out on 401
src/news.tsx                what every page shares: the open list, search, feeds, actions
src/shell/                  tab bar (phones), sidebar (iPad), the page for crashes
src/screens/                one file per page
src/components/             rows, swipes, the reader and the swipe to the next article
src/ds/                     the Daylight controls, and `useLayout` (phone, iPad)
src/hooks/                  useArticles (paging), useArticleActions (optimistic), useRefresh
src/auth/                   SSO: PKCE pair, browser flow, redirect parser
src/api.ts                  the only place a BetterNewsClient is built
src/credentials.ts          expo-secure-store: the token (a password), and the server, kept after signing out
```

The tab bar, the page stack and the swipes are the system's own, through `expo-router` and
`react-native-gesture-handler`: there is no gesture or navigation code to maintain here.

## Rules this client follows

The server decides what a reader sees; this app renders it. `article.title` is
already the de-clickbaited headline, `original_title` is non-null only when it
really was rewritten, and `blocks` arrive classified. Reimplementing any of that
here is how the phone and the browser start disagreeing — the API exists to stop
it. See `shared/api.ts`, which both clients import.

A block group with a non-null `aside` is older-news padding: it collapses behind
a toggle and is never dropped, matching the web reader.

## The `@shared` alias needs two things

`metro.config.js` needs `watchFolders` **and** a `resolveRequest` mapping.
Dropping either one breaks `expo export` (the production bundle) even when
`expo start` still resolves `@shared/api`. Before SDK 58 a third setting,
`experiments.onDemandFilesystem: false`, was needed too; SDK 58 removed that
filesystem mode, so the setting is gone.

## Tests, and what they do not cover

`npm test` covers the logic that decides *what* happens, which is pure and is
where the mistakes live: whether an action toggles or sets, whether an error is
a 401 (including one that lost its prototype crossing a bundler boundary), what
`fetch`'s single opaque failure string should say to a reader, base-URL
normalisation, and sign-in — the PKCE pair hashes the way the server's S256
check recomputes it, the redirect parser takes a code only from exactly
`betternews://auth`, and the device label truncates where the server does. The
native modules sign-in depends on (`expo-crypto`, `expo-secure-store`) are faked
in `jest.setup.js`; the crypto fake hashes with Node's real crypto, so the PKCE
assertion is arithmetic, not a tautology.

The screens are tested too, with `@testing-library/react-native` 14, whose
`render` and `fireEvent` are async: a call without `await` renders nothing.
`src/__tests__/main.test.tsx` covers the list, the article, search, settings and
the three layouts (phone, iPad portrait, iPad landscape);
`src/__tests__/start.test.tsx` covers signing in and an unreachable server.
Gestures, scrolling, rotation and keychain storage stay unverified until the app
runs on a device.

## The design

Daylight, shared by all of homestack's apps. `src/daylight/theme.native.js` is a
copy of the kit's tokens: never edit it here. `src/ds/` holds the controls built
on it, and the font is the system's. The light, dark and tinted app icons are in
`assets/`.

## Known gaps

- Embeds render as a link; there is no WebView.
- Android release builds against a plain-HTTP server need `expo-build-properties`
  with `usesCleartextTraffic: true`.
- The SSO round trip — the real browser, the real provider, the redirect back
  into the app — can only be proven on a device; `openAuthSessionAsync` does not
  run under Jest. Its pure halves (PKCE, parsing) are tested.
