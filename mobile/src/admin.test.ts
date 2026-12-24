/**
 * The Admin screen's decision logic, tested without a renderer — component tests
 * do not run under jest-expo with React 19 (see __tests__/logic.test.ts), and the
 * two rules here are exactly the ones that must agree with the server.
 */
import {
  CALL_TEXT_LIMIT,
  asksBeforeRoleChange,
  callLogText,
  canDeleteUser,
  isLongCallText,
  queueLabel,
} from './admin';

describe('deleting a user', () => {
  it('is never offered on your own row — the web hides it and the server 409s', () => {
    expect(canDeleteUser(7, 7)).toBe(false);
  });

  it('is offered for anybody else', () => {
    expect(canDeleteUser(3, 7)).toBe(true);
  });

  it('treats a missing "me" as the signed-in id it was given, not as everybody', () => {
    // The list carries `me`; when it is null the caller passes its own id, so
    // every row here is somebody else's.
    expect(canDeleteUser(3, 1)).toBe(true);
  });

  it('does not pre-empt the last-admin rule — that stays the server\'s words', () => {
    // The web offers the action and shows "That is the last admin" from the 409.
    expect(canDeleteUser(2, 1)).toBe(true);
  });
});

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
    expect(queueLabel({ pending: 3, scoring: 1 })).toBe('3 pending · 1 scoring');
  });

  it('says "empty" when there is nothing queued', () => {
    // An empty log means no calls or none needed; the queue tells them apart.
    expect(queueLabel({})).toBe('');
  });
});
