/**
 * The build-time iOS config (app.config.ts), tested without Expo's loader.
 *
 * This repo is public, so the bundle id and the Apple team are never hardcoded
 * — app.config.ts reads them from the environment at prebuild time. A wrong
 * value there means an app that installs beside (not over) the reader's own,
 * or a signing error with no clue attached, so the fallbacks are pinned here.
 */
import {
  appleTeamId,
  DEFAULT_IOS_BUNDLE_ID,
  iosBundleIdentifier,
} from '../../app.config';

describe('iOS bundle identifier', () => {
  it('comes from IOS_BUNDLE_ID when set', () => {
    expect(iosBundleIdentifier({ IOS_BUNDLE_ID: 'com.example.news' })).toBe(
      'com.example.news',
    );
  });

  it('falls back to the shipped default, so tests and CI need no env', () => {
    expect(iosBundleIdentifier({})).toBe(DEFAULT_IOS_BUNDLE_ID);
    expect(DEFAULT_IOS_BUNDLE_ID).toBe('com.betternews.mobile');
  });

  it('treats blank or whitespace as unset', () => {
    // A stray `IOS_BUNDLE_ID=" "` would otherwise reach Xcode and fail with an
    // error that never names the variable.
    expect(iosBundleIdentifier({ IOS_BUNDLE_ID: '' })).toBe(DEFAULT_IOS_BUNDLE_ID);
    expect(iosBundleIdentifier({ IOS_BUNDLE_ID: '   ' })).toBe(DEFAULT_IOS_BUNDLE_ID);
  });

  it('trims surrounding whitespace', () => {
    expect(iosBundleIdentifier({ IOS_BUNDLE_ID: ' com.example.news\n' })).toBe(
      'com.example.news',
    );
  });
});

describe('Apple team id', () => {
  it('comes from APPLE_TEAM_ID when set', () => {
    expect(appleTeamId({ APPLE_TEAM_ID: 'ABCDE12345' })).toBe('ABCDE12345');
  });

  it('stays undefined when unset, so a free Personal Team is picked by Xcode', () => {
    // Emitting `appleTeamId: ""` into the config makes automatic signing fail;
    // omitting the key lets Xcode use whichever team the user signed in with.
    expect(appleTeamId({})).toBeUndefined();
    expect(appleTeamId({ APPLE_TEAM_ID: '   ' })).toBeUndefined();
  });

  it('trims surrounding whitespace', () => {
    expect(appleTeamId({ APPLE_TEAM_ID: ' ABCDE12345 ' })).toBe('ABCDE12345');
  });
});
