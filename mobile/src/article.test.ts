import { factsOf, matchOf, plural, relativeTime } from './article';

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

it.each([
  [-90, 'now'], [0, 'now'], [24, '24m'], [125, '2h'], [3 * 1440, '3d'], [15 * 1440, '2w'], [70 * 1440, '2mo'],
])('a story from %d minutes ago is "%s"', (minutes, text) => {
  expect(relativeTime(ago(minutes))).toBe(text);
});

it('has no age without a date it can read', () => {
  expect(relativeTime(null)).toBe('');
  expect(relativeTime('yesterday')).toBe('');
});

it('says what the score is, and nothing without one', () => {
  expect(matchOf({ score: 0.926 })).toBe('93 match');
  expect(matchOf({ score: null })).toBeNull();
});

it('puts the paper, the age and the other feeds in one line', () => {
  expect(factsOf({ published_at: ago(120), duplicate_count: 2 }, 'Tech Daily')).toBe('Tech Daily, 2h, 2 other feeds');
  expect(factsOf({ published_at: null, duplicate_count: 1 }, undefined)).toBe('1 other feed');
});

it('counts in plain words', () => {
  expect([plural(1, 'feed'), plural(0, 'feed')]).toEqual(['1 feed', '0 feeds']);
});
