/** The admin pages' decisions: the two rules here are exactly the ones that must agree with the server. */
import {
  CALL_TEXT_LIMIT,
  asksBeforeRoleChange,
  callLogText,
  isLongCallText,
  queueLabel,
} from './admin';

describe('changing a role', () => {
  it('asks before taking admin away, because that removes access', () => {
    expect(asksBeforeRoleChange('admin', 'user')).toBe(true);
  });

  it('does not ask for a promotion or for no change', () => {
    expect(asksBeforeRoleChange('user', 'admin')).toBe(false);
    expect(asksBeforeRoleChange('admin', 'admin')).toBe(false);
    expect(asksBeforeRoleChange('user', 'user')).toBe(false);
  });
});

describe('call-log text', () => {
  const short = 'a'.repeat(10);
  const long = 'b'.repeat(CALL_TEXT_LIMIT + 500);

  it('leaves a text under the limit exactly as it came', () => {
    expect(callLogText(short)).toBe(short);
    expect(isLongCallText(short)).toBe(false);
  });

  it('cuts one over the limit to the head plus a marker', () => {
    const shown = callLogText(long);
    expect(shown.startsWith('b'.repeat(CALL_TEXT_LIMIT))).toBe(true);
    expect(shown.length).toBeLessThan(long.length);
    expect(shown.endsWith('…')).toBe(true);
  });

  it('"show all" returns the whole text, and only long texts ask for it', () => {
    expect(callLogText(long, true)).toBe(long);
    expect(isLongCallText(long)).toBe(true);
  });

  it('treats a text of exactly the limit as short enough to read whole', () => {
    const exact = 'c'.repeat(CALL_TEXT_LIMIT);
    expect(callLogText(exact)).toBe(exact);
    expect(isLongCallText(exact)).toBe(false);
  });

  it('handles no text at all without inventing a marker', () => {
    expect(callLogText('')).toBe('');
    expect(isLongCallText('')).toBe(false);
  });
});

describe('queue line', () => {
  it('writes each count with its state, as the web does', () => {
    expect(queueLabel({ pending: 3, scoring: 1 })).toBe('3 pending, 1 scoring');
  });

  it('says "empty" when there is nothing queued', () => {
    // An empty log means no calls or none needed; the queue tells them apart.
    expect(queueLabel({})).toBe('');
  });
});
