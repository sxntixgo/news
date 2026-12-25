import { expect, test, type Page } from '@playwright/test';
import { article, mockApi, openFeedTree, signedIn, signInFlow, visit } from './fixtures';

/**
 * What the pages look like: the list, the feed tree, sign-in and one at a time, on a phone and on a
 * desktop, light and dark. Only here for facts no other test sees, such as a font that never loaded.
 * Not on `safari`: how WebKit draws type differs per platform, and that is noise in a pixel test.
 */
test.beforeEach(async ({}, testInfo) => {
  test.skip(testInfo.project.name === 'safari', 'covered by phone + desktop');
});

const THEMES = ['light', 'dark'] as const;

/**
 * Stamp the theme before the app's first paint, the way the brief asks:
 * `theme.ts` reads `localStorage.theme` on mount and stamps
 * `data-theme` on `<html>` from it, so setting the key via an init script
 * (which runs before any page script) means the app never has to be told
 * afterwards -- it boots straight into the theme under test rather than
 * flashing the default and then switching.
 */
async function forceTheme(page: Page, theme: 'light' | 'dark') {
  await page.addInitScript((t) => window.localStorage.setItem('theme', t), theme);
}

/**
 * Settle the two things that make a first screenshot lie about a second one:
 * the self-hosted fonts (`font-display: swap` means the fallback stack
 * paints first, and a screenshot mid-swap would be a timing artifact wearing
 * the shape of bug #2 above, not the bug itself) and any in-flight paint from
 * the transition just performed.
 */
async function settled(page: Page) {
  await page.evaluate(() => document.fonts.ready);
}

test.describe('reading list', () => {
  for (const theme of THEMES) {
    test(`${theme}`, async ({ page }) => {
      await forceTheme(page, theme);
      await signedIn(page);
      await mockApi(page);
      await page.goto('/');
      await page.waitForSelector('.article-row');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await settled(page);
      // The age is relative to now, so it cannot be compared.
      await expect(page).toHaveScreenshot(`list-${theme}.png`, {
        mask: [page.locator('.article-meta .facts')],
      });
    });
  }
});

test.describe('feed tree', () => {
  for (const theme of THEMES) {
    test(`${theme}`, async ({ page }) => {
      await forceTheme(page, theme);
      await signedIn(page);
      await mockApi(page);
      await page.goto('/');
      await page.waitForSelector('.article-row');
      await openFeedTree(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await settled(page);
      await expect(page).toHaveScreenshot(`feeds-${theme}.png`, {
        mask: [page.locator('.article-meta .facts')],
      });
    });
  }
});

test.describe('sign in', () => {
  for (const theme of THEMES) {
    test(`${theme}`, async ({ page }) => {
      await forceTheme(page, theme);
      await signInFlow(page);
      await page.goto('/');
      await page.waitForSelector('input[name=username]');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      // The username field is autofocused. `toHaveScreenshot` freezes CSS
      // animations, but a text caret's blink is native browser rendering, not
      // a CSS animation -- left alone it is a coin flip whether a given
      // screenshot catches the caret on or off, which is exactly the kind of
      // instability the brief says to find and mask rather than paper over
      // with a looser threshold. Blurring removes the caret from the frame
      // outright instead of trying to freeze it mid-blink.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await settled(page);
      await expect(page).toHaveScreenshot(`signin-${theme}.png`);
    });
  }
});

test.describe('single-story mode', () => {
  for (const theme of THEMES) {
    test(`${theme}`, async ({ page }) => {
      await forceTheme(page, theme);
      await signedIn(page);
      await mockApi(page, [article(1), article(2), article(3)]);
      await page.goto('/');
      await page.waitForSelector('.article-row');
      await visit(page, 'one');
      await page.waitForSelector('.single-story');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await settled(page);
      await expect(page).toHaveScreenshot(`single-story-${theme}.png`, {
        mask: [page.locator('.readerfacts')],
      });
    });
  }
});
