import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Article } from '../../shared/api';
import { ARTICLES, ME, article, asReader, mockApi, openApp, signInFlow, signedIn, visit } from './fixtures';

const css = readFileSync(new URL('../src/news.css', import.meta.url), 'utf8');

test('news.css names tokens and never a hex value', () => {
  // A token follows the theme; a literal cannot.
  expect(css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
});

test('every token news.css uses is defined', () => {
  // A typo in var() is silent: the property does not apply and the result looks plausible.
  const theme = ['theme.css', 'daylight.css', 'shell.css']
    .map((f) => readFileSync(new URL(`../src/daylight/${f}`, import.meta.url), 'utf8')).join('\n');
  // news.css may define tokens of its own (--text-scale, the Text size setting).
  const defined = new Set([theme, css].flatMap((src) => src.match(/--[a-z0-9-]+(?=\s*:)/g) ?? []));
  const used = [...css.matchAll(/var\(\s*(--[a-z0-9-]+)/g)].map((m) => m[1]!);
  expect(used.filter((t) => !defined.has(t))).toEqual([]);
});

test.describe('dialogs', () => {
  test.beforeEach(({ page }) => openApp(page));

  for (const [key, label] of [['Control+k', 'Command palette'], ['?', 'Keyboard shortcuts']] as const) {
    test(`${label} says what it is, keeps the focus and gives it back`, async ({ page }) => {
      const opener = page.getByRole('button', { name: 'Mark all read' });
      await opener.focus();
      await page.keyboard.press(key);
      const dialog = page.getByRole('dialog', { name: label });
      await expect(dialog).toHaveAttribute('aria-modal', 'true');
      for (let i = 0; i < 25; i++) await page.keyboard.press('Tab');
      expect(await dialog.evaluate((el) => el.contains(document.activeElement)), 'focus left the dialog').toBe(true);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
    });
  }

  test('a dangerous confirmation starts on Cancel', async ({ page }) => {
    await visit(page, 'settings/feeds');
    await page.getByRole('button', { name: 'The Verge, more' }).click();
    await page.getByRole('menuitem', { name: 'Delete feed' }).click();
    await expect(page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' })).toBeFocused();
  });
});

test.describe('nothing needs the command palette', () => {
  test.beforeEach(({ page }) => openApp(page));

  test('an admin reaches every section', async ({ page, isMobile }) => {
    await visit(page, 'settings');
    // Two groups: yours (the account menu's "Your account") and the app's (Settings).
    const yours = ['Profile', 'Your stats'];
    const app = ['View', 'Feeds', 'LLM server', 'Retention', 'Users', 'Feedback', 'Single sign-on', 'Activity'];
    if (isMobile) {
      await expect(page.locator('.settingslist b')).toHaveText([...yours, ...app, 'Sign out']);
    } else {
      await expect(page.getByRole('tab')).toHaveText(app);
      await visit(page, 'settings/profile');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your account');
      await expect(page.getByRole('tab')).toHaveText(yours);
    }
    await visit(page, 'settings/server');
    await expect(page.getByRole('button', { name: 'Open log' })).toBeVisible();
    await visit(page, 'settings/view');
    await expect(page.getByRole('button', { name: 'Show shortcuts' })).toBeVisible();
    await visit(page, 'settings/profile');
    await expect(page.locator('main').getByRole('button', { name: 'Sign out' })).toBeVisible();
  });

  test('the password form is for people who signed in with one', async ({ page }) => {
    await visit(page, 'settings/profile');
    await expect(page.getByLabel('Repeat the new password')).toBeVisible();

    await page.route('**/api/v1/me', (r) => r.fulfill({ json: { ...ME, can_change_password: false } }));
    await page.reload();
    await expect(page.locator('main').getByRole('button', { name: 'Sign out' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Password' })).toHaveCount(0);
  });

  test('a reader sees nothing that is for admins', async ({ page }) => {
    await asReader(page);
    await expect(page.getByRole('button', { name: 'Refresh' })).toHaveCount(0);
    await visit(page, 'settings');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
    for (const name of [/^LLM server/, /^Retention/, /^Users/, /^Your stats/]) {
      await expect(page.getByRole('button', { name }).or(page.getByRole('tab', { name })).or(page.getByRole('link', { name }))).toHaveCount(0);
    }
    // Nor by typing the address.
    for (const hash of ['settings/users', 'settings/server', 'settings/stats', 'stats', 'log']) {
      await visit(page, hash);
      await expect(page.getByText(/guest|Model server|Score limit|Record calls/)).toHaveCount(0);
    }
    await visit(page, 'settings/profile');
    await expect(page.locator('main').getByRole('button', { name: 'Sign out' })).toBeVisible();
  });

  test('every button has a name', async ({ page }) => {
    for (const hash of ['', 'feeds', 'settings/feeds', 'settings/server']) {
      await visit(page, hash);
      await page.waitForTimeout(100);
      const nameless = await page.locator('button, a').evaluateAll((els) => els
        .filter((el) => !el.textContent?.trim() && !el.getAttribute('aria-label')).map((el) => el.outerHTML.slice(0, 80)));
      expect(nameless).toEqual([]);
    }
  });
});

/**
 * Every text node, with its color as painted: each background over the one behind it, dimmed by the
 * opacity between it and the root. Reading only the declared color once hid a 2.19:1 headline.
 */
const contrastProbe = () => {
  const canvas = document.createElement('canvas').getContext('2d')!;
  const parse = (v: string) => { const m = v.match(/^rgba?\(([^)]+)\)/); if (m) return m[1]!.split(/[, /]+/).map(Number); canvas.fillStyle = v; return parseHex(canvas.fillStyle as string); };
  const parseHex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const lum = (c: number[]) => {
    const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const over = (fg: number[], bg: number[], a: number) => fg.map((v, i) => bg[i]! + (v - bg[i]!) * a);
  const out: { label: string; ratio: number; need: number }[] = [];
  document.querySelectorAll('*').forEach((el) => {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim())) return;
    if (!(el as HTMLElement).checkVisibility?.({ visibilityProperty: true }) || el.closest(':disabled, .dl-sr')) return;
    const chain: Element[] = [];
    for (let n: Element | null = el; n; n = n.parentElement) chain.unshift(n);
    let bg = [255, 255, 255];
    let alpha = 1;
    for (const n of chain) {
      const cs = getComputedStyle(n);
      alpha *= Number(cs.opacity);
      const b = parse(cs.backgroundColor);
      const a = b.length > 3 ? b[3]! : 1;
      if (a > 0) bg = over(b.slice(0, 3), bg, a * alpha);
    }
    if (alpha === 0) return;
    const cs = getComputedStyle(el);
    const c = parse(cs.color);
    const [l1, l2] = [lum(over(c.slice(0, 3), bg, (c.length > 3 ? c[3]! : 1) * alpha)), lum(bg)];
    const size = parseFloat(cs.fontSize);
    out.push({
      label: `${el.tagName}.${el.className} "${el.textContent!.trim().slice(0, 24)}"`,
      ratio: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05),
      need: size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700) ? 3 : 4.5,
    });
  });
  return out;
};

const MIXED: Article[] = [
  article(1, { state: { read: true, saved: true, dismissed: false, opinion: 'liked' } }), ...ARTICLES.slice(1),
];

for (const theme of ['light', 'dark'] as const) {
  test(`all text has enough contrast in ${theme}`, async ({ page, context }) => {
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openApp(page, MIXED);
    await context.setOffline(true); // the offline bar is part of what must be readable
    await expect(page.getByText('You are offline.')).toBeVisible();
    await context.setOffline(false);
    for (const hash of ['', 'feeds', 'log', 'settings', 'settings/stats', 'settings/view', 'settings/profile', 'settings/feeds', 'settings/server', 'settings/retention', 'settings/users']) {
      await visit(page, hash);
      await page.waitForTimeout(250);
      await expect.poll(async () => (await page.evaluate(contrastProbe)).length).toBeGreaterThan(3);
      const measured = await page.evaluate(contrastProbe);
      expect(measured.filter((m) => m.ratio < m.need).map((m) => `${m.label} ${m.ratio.toFixed(2)}`), `#${hash}`).toEqual([]);
    }
  });

  test(`sign-in has enough contrast in ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    await signInFlow(page);
    await page.goto('/');
    await page.locator('input[name=username]').waitFor();
    expect((await page.evaluate(contrastProbe)).filter((m) => m.ratio < m.need)).toEqual([]);
  });
}

test('the font is ours, and nothing comes from another server', async ({ page }) => {
  const external: string[] = [];
  page.on('request', (r) => { if (/^https?:/.test(r.url()) && !r.url().includes('localhost')) external.push(r.url()); });
  await signedIn(page);
  await mockApi(page);
  await page.goto('/');
  await page.waitForSelector('.article-row');
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('16px Figtree'))).toBe(true);
  expect(external).toEqual([]);
});
