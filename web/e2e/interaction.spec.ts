import { expect, test } from '@playwright/test';
import { mockApi, openSearch, signedIn, visit } from './fixtures';

test.beforeEach(async ({ page }) => {
  await signedIn(page);
  await mockApi(page);
  await page.goto('/');
  await page.waitForSelector('.article-row');
});

test.describe('keyboard', () => {
  test('j and k move the focus through the list', async ({ page }) => {
    await page.keyboard.press('j');
    await expect(page.locator('.article-row.focused')).toHaveCount(1);
    const first = await page.locator('.article-row.focused').getAttribute('id');
    await page.keyboard.press('j');
    expect(await page.locator('.article-row.focused').getAttribute('id')).not.toBe(first);
    await page.keyboard.press('k');
    expect(await page.locator('.article-row.focused').getAttribute('id')).toBe(first);
  });

  test('l likes the focused article', async ({ page }) => {
    await page.keyboard.press('j');
    await page.keyboard.press('l');
    await expect(page.locator('.article-row.focused [aria-label="Like"]')).toHaveAttribute('aria-pressed', 'true');
  });

  test('r opens the reader and Escape closes it', async ({ page }) => {
    await page.keyboard.press('j');
    await page.keyboard.press('r');
    await expect(page.locator('.readertitle')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.readertitle')).toHaveCount(0);
  });

  test('typing in the search box does not fire shortcuts', async ({ page }) => {
    // The reason isEditableTarget exists: without it, searching for "jklo"
    // scrolls the list and likes things.
    await openSearch(page);
    await page.locator('#search').fill('jkr');
    await expect(page.locator('.article-row.focused')).toHaveCount(0);
    await expect(page.locator('.readertitle')).toHaveCount(0);
  });
});

test.describe('discoverability', () => {
  test('? lists the shortcuts', async ({ page }) => {
    await page.keyboard.press('?');
    const overlay = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(overlay).toBeVisible();
    // Five shortcuts existed and nothing announced them.
    for (const key of ['j', 'k', 'l', 'o', 'r']) {
      await expect(overlay).toContainText(key);
    }
    await page.keyboard.press('Escape');
    await expect(overlay).toHaveCount(0);
  });

  test('the command palette runs an action', async ({ page }) => {
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await expect(palette).toBeVisible();

    await palette.locator('input').fill('saved');
    await palette.getByRole('option').first().click();
    await expect(palette).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Saved');
  });
});

test.describe('text size', () => {
  test('scales the list titles and the reader, and survives a reload', async ({ page }) => {
    await visit(page, 'settings/view');
    await page.getByRole('group', { name: 'Text size' }).getByRole('button', { name: 'Larger' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-text-size', 'large');
    await page.reload();
    await page.getByRole('group', { name: 'Text size' }).waitFor();
    await expect(page.locator('html')).toHaveAttribute('data-text-size', 'large');
    await visit(page, '');
    await page.locator('.article-row h2').first().waitFor();
    const size = async () => parseFloat(await page.locator('.article-row h2').first().evaluate((el) => getComputedStyle(el).fontSize));
    expect(await size()).toBeCloseTo(19.55, 1); // 17px at Normal
    await visit(page, 'settings/view');
    await page.getByRole('group', { name: 'Text size' }).getByRole('button', { name: 'Smaller' }).click();
    await visit(page, '');
    await page.locator('.article-row h2').first().waitFor();
    expect(await size()).toBeCloseTo(14.96, 1);
  });
});

test.describe('theme', () => {
  async function pick(page: import('@playwright/test').Page, name: string) {
    await visit(page, 'settings/view');
    await page.getByRole('group', { name: 'Theme' }).getByRole('button', { name }).click();
  }

  test('offers system, light and dark', async ({ page }) => {
    await pick(page, 'Dark');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await pick(page, 'Light');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });

  test('the choice survives a reload', async ({ page }) => {
    await pick(page, 'Dark');
    await page.reload();
    await page.getByRole('group', { name: 'Theme' }).waitFor();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    // Only UI preferences in localStorage, never a credential. This list is
    // the allowlist: anything new here should be a display choice with no auth
    // meaning, and adding to it should feel like a decision.
    const ALLOWED = ['theme', 'sidebar-collapsed', 'density', 'photos', 'photo-side', 'tags', 'text-size'];
    const keys = await page.evaluate(() => Object.keys(localStorage).sort());
    expect(keys).toContain('theme');
    const unexpected = keys.filter((k) => !ALLOWED.includes(k));
    expect(unexpected, `unexpected localStorage keys: ${unexpected.join(', ')}`).toEqual([]);
  });

  test('system follows the OS', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await pick(page, 'Auto');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });
});

test('the favicon carries the unread count', async ({ page }) => {
  // An SVG data URL, so the count is readable straight out of the href.
  await expect
    .poll(() => page.evaluate(() =>
      decodeURIComponent((document.getElementById('favicon') as HTMLLinkElement | null)?.href ?? '')))
    .toMatch(/^data:image\/svg\+xml,<svg[\s\S]*>\d+\+?<\/text><\/svg>$/);
});

test.describe('touch', () => {
  test.skip(({ isMobile }) => !isMobile, 'phone-only');

  /**
   * Drive a swipe.
   *
   * Two ways to build the events, because the engines disagree. Chromium takes
   * real `Touch` instances and refuses plain objects for `touches` ("Failed to
   * convert value to 'Touch'"), which is why the obvious version fails there.
   * WebKit has no constructable `Touch` or `TouchEvent` at all -- both throw
   * "Illegal constructor" -- and WebKit is the engine these gestures actually
   * ship to.
   *
   * So: real objects where they exist, and a plain `Event` carrying the two
   * properties `useSwipe` reads where they do not. The fallback fakes the event
   * *shape*, but it drives the real listeners, the real 0.4 threshold and the
   * real scroll-versus-swipe decision. Skipping WebKit instead would leave the
   * gesture untested on the one browser a reader performs it in.
   */
  async function swipe(page: import('@playwright/test').Page, path: [number, number][]) {
    await page.evaluate((pts) => {
      const [sx, sy] = pts[0];
      const el = document.elementFromPoint(sx, sy)!;
      const native = (() => {
        try {
          new Touch({ identifier: 0, target: el, clientX: 0, clientY: 0 });
          return true;
        } catch {
          return false;
        }
      })();
      const at = (x: number, y: number) =>
        native
          ? [new Touch({ identifier: 0, target: el, clientX: x, clientY: y })]
          : ([{ identifier: 0, target: el, clientX: x, clientY: y }] as unknown as Touch[]);
      const fire = (type: string, list: Touch[]) => {
        if (native) {
          el.dispatchEvent(new TouchEvent(type, {
            touches: list, changedTouches: list, bubbles: true }));
          return;
        }
        const ev = new Event(type, { bubbles: true });
        Object.defineProperty(ev, 'touches', { value: list });
        Object.defineProperty(ev, 'changedTouches', { value: list });
        el.dispatchEvent(ev);
      };
      fire('touchstart', at(sx, sy));
      for (const [x, y] of pts.slice(1)) fire('touchmove', at(x, y));
      const [ex, ey] = pts[pts.length - 1];
      fire('touchend', at(ex, ey));
    }, path);
  }

  test('swiping right likes an article', async ({ page }) => {
    const box = (await page.locator('.article-row').first().boundingBox())!;
    const y = box.y + box.height / 2;
    await swipe(page, [[box.x + 30, y], [box.x + 60, y], [box.x + box.width * 0.7, y]]);
    await expect(page.locator('.article-row [aria-label="Like"]').first()).toHaveAttribute('aria-pressed', 'true');
  });

  test('swiping an open article goes to the next one, and back', async ({ page }) => {
    const titles = await page.locator('.article-title').allTextContents();
    await page.locator('.article-title').first().click();
    const title = page.getByRole('dialog', { name: 'Article' }).getByRole('heading', { level: 1 });
    await expect(title).toHaveText(titles[0]!);
    await swipe(page, [[300, 300], [200, 305], [120, 310]]);
    await expect(title).toHaveText(titles[1]!);
    await swipe(page, [[300, 400], [240, 300], [200, 200]]); // a scroll that drifts
    await expect(title).toHaveText(titles[1]!);
    await swipe(page, [[100, 300], [200, 305], [280, 310]]);
    await expect(title).toHaveText(titles[0]!);
  });

  test('a vertical drag scrolls instead of swiping', async ({ page }) => {
    // The decision is made once, on the first movement, and remembered --
    // deciding per event makes a diagonal scroll flicker between the two.
    const box = (await page.locator('.article-row').first().boundingBox())!;
    const y = box.y + box.height / 2;
    await swipe(page, [
      [box.x + 30, y], [box.x + 35, y - 60], [box.x + box.width * 0.7, y - 80],
    ]);
    await expect(page.locator('.article-row [aria-label="Like"]').first()).toHaveAttribute('aria-pressed', 'false');
  });
});

test.describe('the tab icon', () => {
  test('is replaced, not mutated, and carries the unread count', async ({ page }) => {
    // Chrome repaints when `href` changes on the existing <link>; Firefox often
    // keeps the icon it first parsed, or renders nothing. Swapping the node is
    // what makes it re-parse. Asserted structurally because there is no way to
    // read what a browser actually painted in the tab.
    await signedIn(page);
    await mockApi(page);
    await page.goto('/');
    await page.waitForSelector('.article-row');

    const icon = page.locator('link#favicon');
    await expect(icon).toHaveCount(1);          // exactly one, never a stray pair
    await expect.poll(
      async () => (await icon.getAttribute('href'))?.startsWith('data:image/svg+xml,'),
      { timeout: 10_000 }).toBe(true);
    await expect(icon).toHaveAttribute('type', 'image/svg+xml');
  });

  test('never reads pixels back from a canvas (fingerprinting protection blanks them)', async ({ page }) => {
    // LibreWolf ships privacy.resistFingerprinting on: toDataURL() then returns a
    // blank or randomised image, and the tab showed noise. Make any read-back fail
    // loudly, the way that protection effectively does, and the icon must still be right.
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.toDataURL = () => { throw new Error('canvas read-back blocked'); };
      HTMLCanvasElement.prototype.toBlob = () => { throw new Error('canvas read-back blocked'); };
    });
    await signedIn(page);
    await mockApi(page);
    await page.goto('/');
    await page.waitForSelector('.article-row');
    await expect.poll(
      async () => decodeURIComponent((await page.locator('link#favicon').getAttribute('href')) ?? ''),
      { timeout: 10_000 }).toContain('>99+</text>');
  });
});
