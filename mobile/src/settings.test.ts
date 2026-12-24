/**
 * The Settings screen's pure decisions, tested without a renderer — component
 * tests do not run under jest-expo with React 19 (see __tests__/logic.test.ts),
 * so every rule that could hide in a panel lives here instead. Each one mirrors
 * what web/src/screens/Settings.tsx does; the phone must never be weaker.
 */
import {
  CLEAR_READ_MESSAGE,
  notInstalledOption,
  parsePort,
  parseRetentionDays,
  pruneMessage,
  serverBusy,
  configuredModelMissing,
} from './settings';

describe('the "not installed" flag', () => {
  it('fires when the server says the job\'s model is missing', () => {
    // The web's per-job banner: `a.installed === false`. This is the knowledge
    // that stops a configured-but-absent model failing silently on every call.
    expect(configuredModelMissing({ installed: false })).toBe(true);
  });

  it('stays quiet when the model is there, and when the server cannot say', () => {
    // null means unreachable — unknown, which is not the same as missing.
    expect(configuredModelMissing({ installed: true })).toBe(false);
    expect(configuredModelMissing({ installed: null })).toBe(false);
  });

  it('keeps an explicit choice that the server did not report in the list', () => {
    // The web adds "… — not installed" rather than silently swapping it out,
    // or the panel would show a model the server is not using.
    expect(notInstalledOption('ministral-3:14b', ['llama3.2:3b'])).toBe(true);
  });

  it('does not add one for a choice that is installed, nor for no choice at all', () => {
    // Blank means the job falls back — there is nothing configured to flag.
    expect(notInstalledOption('llama3.2:3b', ['llama3.2:3b'])).toBe(false);
    expect(notInstalledOption('', [])).toBe(false);
  });
});

describe('the port field', () => {
  it('accepts a real port as a number', () => {
    expect(parsePort('11434')).toEqual({ ok: true, value: 11434 });
  });

  it('treats blank as "fall back to the environment", not as invalid', () => {
    // The web says so out loud: "Blank, so the environment is used".
    expect(parsePort('')).toEqual({ ok: true, value: null });
    expect(parsePort('   ')).toEqual({ ok: true, value: null });
  });

  it('refuses anything outside one real port range', () => {
    // The server would accept the string and fail on every call; the phone
    // refuses to save what it cannot dial.
    expect(parsePort('0').ok).toBe(false);
    expect(parsePort('65536').ok).toBe(false);
    expect(parsePort('-1').ok).toBe(false);
  });

  it('refuses text that is not a whole port', () => {
    expect(parsePort('abc').ok).toBe(false);
    expect(parsePort('114.5').ok).toBe(false);
  });
});

describe('the retention days field', () => {
  it('accepts a whole number of days, zero included (the web input allows min=0)', () => {
    expect(parseRetentionDays('15')).toEqual({ ok: true, value: 15 });
    expect(parseRetentionDays('0')).toEqual({ ok: true, value: 0 });
  });

  it("refuses blank — the web's Number(\"\") would store 0 and prune everything", () => {
    // Stronger than the web on purpose: an empty box must never mean "delete
    // everything older than today".
    expect(parseRetentionDays('').ok).toBe(false);
    expect(parseRetentionDays('   ').ok).toBe(false);
  });

  it('refuses negatives and fractions', () => {
    expect(parseRetentionDays('-3').ok).toBe(false);
    expect(parseRetentionDays('7.5').ok).toBe(false);
    expect(parseRetentionDays('two weeks').ok).toBe(false);
  });
});

describe('busy is not dead', () => {
  it('recognises the server\'s own busy wording, both codes', () => {
    // Same regex as the web panel: these messages ask for patience and must
    // not read like a broken setup.
    expect(serverBusy('http://moon:11434 is busy (HTTP 503): retry in a few minutes')).toBe(true);
    expect(serverBusy('http://moon:11434 is busy (HTTP 429): retry in a few minutes')).toBe(true);
  });

  it('does not stretch it over any other failure', () => {
    expect(serverBusy('connection refused')).toBe(false);
    expect(serverBusy('')).toBe(false);
    // "busy" alone is not the server's phrase; only its exact form counts.
    expect(serverBusy('is busy (HTTP 500)')).toBe(false);
  });
});

describe('the deleting confirmations', () => {
  it('asks with the web\'s own words before pruning', () => {
    expect(pruneMessage(128)).toBe('Delete 128 articles now?');
  });

  it('asks with the web\'s own words before clearing read for everyone', () => {
    expect(CLEAR_READ_MESSAGE).toBe('Clear read articles for every reader?');
  });
});
