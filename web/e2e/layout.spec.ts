import { expect, test, type Page } from '@playwright/test';
import { DETAIL, article, articlesAre, inView, mockAdmin, openApp, openFeedTree, visit } from './fixtures';

const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIABAP8AAP///yH5BAEAAAEALAAAAAABAAEAAAICTAEAOw==';

test.beforeEach(({ page }) => openApp(page));

test('no page scrolls sideways', async ({ page }) => {
  // The most common phone regression, and the one nobody notices on a desktop.
  await mockAdmin(page);
  for (const hash of ['', 'feeds', 'log', 'settings', 'settings/stats', 'settings/view', 'settings/profile',
                      'settings/feeds', 'settings/server', 'settings/retention', 'settings/users']) {
    await visit(page, hash);
    await page.waitForTimeout(150);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over, `horizontal overflow on #${hash}`).toBeLessThanOrEqual(0);
  }
});

test('the buttons sit under the headline, on one line with the facts', async ({ page }) => {
  await inView(page, () => page.getByRole('switch', { name: 'Tags' }).click());
  await articlesAre(page, [article(1, { topics: ['campeonato-brasileiro-serie-a'], duplicate_count: 3 })]);
  await page.reload();
  await page.waitForSelector('.article-row');
  const title = (await page.locator('.article-title').first().boundingBox())!;
  const meta = (await page.locator('.article-meta').first().boundingBox())!;
  expect(meta.y).toBeGreaterThanOrEqual(title.y + title.height - 1);
  // The buttons are 44 tall, so anything over that is a second line. A long tag must not cause one.
  expect(meta.height, 'the facts wrapped').toBeLessThan(48);
});

test('every control is big enough to tap', async ({ page }) => {
  for (const where of ['.article-row', '.votes']) {
    const buttons = await page.locator(`${where} .dl-iconbtn`).all();
    expect(buttons.length, 'no buttons found, so this checks nothing').toBeGreaterThan(0);
    for (const b of buttons.slice(0, 9)) {
      const box = (await b.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(40);
    }
  }
});

test('the headline gets most of the row', async ({ page }) => {
  const row = (await page.locator('.article-row').first().boundingBox())!;
  const text = (await page.locator('.article-text').first().boundingBox())!;
  expect(text.width / row.width).toBeGreaterThan(0.6);
});

test('at least four stories fit on a phone, and more when compact', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone only');
  const height = () => page.locator('.article-row').first().evaluate((el) => el.getBoundingClientRect().height);
  const full = await height();
  expect(page.viewportSize()!.height / full).toBeGreaterThan(4);
  await inView(page, () => page.getByRole('switch', { name: 'Compact' }).click());
  expect(await height()).toBeLessThan(full - 30);
  await expect(page.locator('.article-summary').first()).toBeHidden();
});

test('compact drops the hidden reason too, which stays on the score', async ({ page }) => {
  await articlesAre(page, [article(1, { hidden: true, score_reason: 'No stated interest in parking.' })]);
  await page.reload();
  await expect(page.locator('.hidden-reason')).toBeVisible();
  await inView(page, () => page.getByRole('switch', { name: 'Compact' }).click());
  await expect(page.locator('.hidden-reason')).toBeHidden();
  await expect(page.locator('.article-meta .facts').first()).toHaveAttribute('title', 'No stated interest in parking.');
});

test('the facts are the match, the feed, the age and the copies', async ({ page }) => {
  const now = Date.now();
  await articlesAre(page, [
    article(1, { feed_id: 8, score: 0.8, duplicate_count: 3, published_at: new Date(now - 2 * 3600e3).toISOString() }),
    article(2, { feed_id: 7, published_at: new Date(now - 30e3).toISOString() }),
    article(3, { feed_id: 7, published_at: null }),
  ]);
  await page.reload();
  const facts = page.locator('.article-meta .facts');
  await expect(facts.nth(0)).toHaveText('80 match, LA NACION, 2h, 3 other feeds');
  await expect(facts.nth(1)).toHaveText('80 match, The Verge, now');
  // Feeds often have no date: nothing is shown, not "NaN".
  await expect(facts.nth(2)).toHaveText('80 match, The Verge');
});

test('a read story is grayer and never bolder', async ({ page }) => {
  await articlesAre(page, [
    article(1, { state: { read: true, saved: false, dismissed: false, opinion: null } }), article(2),
  ]);
  await page.reload();
  await page.waitForSelector('.article-row');
  const style = (sel: string) => page.locator(sel).evaluate((el) => {
    const c = getComputedStyle(el);
    return { weight: Number(c.fontWeight), color: c.color };
  });
  const read = await style('.article-row.read .article-title');
  const unread = await style('.article-row:not(.read) .article-title');
  expect(read.weight).toBeLessThanOrEqual(unread.weight);
  expect(read.color).not.toBe(unread.color);
});

test.describe('photos', () => {
  test.beforeEach(async ({ page }) => {
    await articlesAre(page, [1, 2].map((i) => article(i, { thumbnail_url: PIXEL })));
    await page.route('**/api/v1/articles/*', (r) => (r.request().method() === 'GET'
      ? r.fulfill({ json: { ...DETAIL, thumbnail_url: PIXEL } }) : r.fallback()));
    await page.reload();
    await page.waitForSelector('.article-row');
  });

  const side = (page: import('@playwright/test').Page) => page.evaluate(() => {
    const [row, thumb, text] = ['.article-row', '.article-thumb', '.article-text'].map((s) => document.querySelector(s)!.getBoundingClientRect());
    return { left: thumb.x + thumb.width / 2 < row.x + row.width / 2, beside: text.y < thumb.bottom && (text.right <= thumb.x || text.x >= thumb.right) };
  });

  test('sit at the right by default, and at the left on request', async ({ page }) => {
    expect(await side(page)).toEqual({ left: false, beside: true });
    await inView(page, () => page.getByRole('group', { name: 'Photo side' }).getByRole('button', { name: 'Left' }).click());
    expect(await side(page)).toEqual({ left: true, beside: true });
    await page.reload();
    await page.waitForSelector('.article-row');
    expect((await side(page)).left).toBe(true);
  });

  test('can be turned off, in the article too', async ({ page }) => {
    const text = () => page.locator('.article-text').first().evaluate((el) => el.getBoundingClientRect().width);
    const narrow = await text();
    await page.locator('.article-title').first().click();
    await expect(page.locator('.cover, .lead').first()).toBeVisible();
    await page.keyboard.press('Escape');

    await inView(page, () => page.getByRole('switch', { name: 'Photos' }).click());
    await expect(page.locator('.article-thumb').first()).toBeHidden();
    expect(await text(), 'the text did not get the room back').toBeGreaterThan(narrow);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-photos', 'off');
    await page.locator('.article-title').first().click();
    await expect(page.locator('.readertitle')).toBeVisible();
    await expect(page.locator('.cover, .lead').first()).toBeHidden();
  });
});

test('density and tags are remembered on this device', async ({ page }) => {
  await expect(page.locator('.meta-tag').first()).toBeHidden();
  await inView(page, async () => {
    await page.getByRole('switch', { name: 'Compact' }).click();
    await page.getByRole('switch', { name: 'Tags' }).click();
  });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await expect(page.locator('.meta-tag').first()).toBeVisible();
});

test('a topic filters the list, and does not open the article', async ({ page }) => {
  await inView(page, () => page.getByRole('switch', { name: 'Tags' }).click());
  const asked = page.waitForRequest((r) => r.url().includes('topic=economy'));
  await page.locator('.meta-tag').first().click();
  await asked;
  await expect(page.locator('.readertitle')).toHaveCount(0);
  const back = page.waitForRequest((r) => r.url().includes('/articles?') && !r.url().includes('topic='));
  await page.getByRole('button', { name: 'Remove filter economy' }).click();
  await back;
});

test('sorting asks the server, and starts at Date', async ({ page }) => {
  await visit(page, 'settings/view');
  const sort = page.getByRole('group', { name: 'Sort by' });
  await expect(sort.getByRole('button', { name: 'Date' })).toHaveAttribute('aria-pressed', 'true');
  const asked = page.waitForRequest((r) => r.url().includes('sort=score'));
  await sort.getByRole('button', { name: 'Score' }).click();
  await asked;
});

test.describe('on a phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'phone only');

  test('the bar has icons with names, and stays on screen', async ({ page }) => {
    const bar = page.locator('.dl-phonebar');
    for (const name of ['Feeds', 'Articles', 'Settings']) {
      await expect(bar.getByRole('link', { name, exact: true })).toBeVisible();
    }
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(bar).toBeInViewport();
  });

  test('the article covers the screen, and its ratings stay in reach', async ({ page }) => {
    await page.locator('.article-title').first().click();
    const reader = page.getByRole('dialog', { name: 'Article' });
    expect((await reader.boundingBox())!.width).toBeGreaterThanOrEqual(page.viewportSize()!.width - 1);
    await expect(reader.locator('.ratebar')).toBeInViewport();
    await reader.getByRole('button', { name: 'Back' }).click();
    await expect(reader).toHaveCount(0);
  });

  test('settings are a list, and each section is a page', async ({ page }) => {
    await page.locator('.dl-phonebar').getByRole('link', { name: 'Settings' }).click();
    await expect(page.getByRole('tab')).toHaveCount(0);
    await expect(page.locator('.dl-navhead')).toHaveText(['You', 'App settings', 'Admin settings']);
    await expect(page.getByRole('region', { name: 'Admin settings' }).getByRole('button', { name: /^Users/ })).toBeVisible();
    await expect(page.getByRole('region', { name: 'App settings' }).getByRole('button', { name: /^Feeds/ })).toBeVisible();
    await page.getByRole('button', { name: /^Users/ }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Users');
    await page.getByRole('button', { name: 'Back to Settings' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
  });

  test('a long feed list does not strand what is under it', async ({ page }) => {
    await page.route('**/api/v1/feeds', (r) => r.fulfill({ json: {
      feeds: Array.from({ length: 30 }, (_, i) => ({ id: i + 1, title: `Feed number ${i + 1}`, unread: i, hidden: 0, saved: 0, paused: false, tags: [], folder_id: null })),
      folders: [], unread: 400, saved: 0, hidden: 0,
    } }));
    await page.reload();
    await page.waitForSelector('.article-row');
    await openFeedTree(page);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const last = (await page.getByRole('button', { name: /^Feed number 30/ }).boundingBox())!;
    const bar = (await page.locator('.dl-phonebar').boundingBox())!;
    expect(last.y + last.height, 'the bar covers the last row').toBeLessThanOrEqual(bar.y);
  });
});

test.describe('on a desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop only');

  test('the article opens beside the list, which keeps its place', async ({ page }) => {
    await expect(page.getByText('Pick an article')).toBeVisible();
    await page.locator('.article-title').first().click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const list = (await page.locator('.listpane').boundingBox())!;
    const reader = (await page.getByRole('region', { name: 'Article', exact: true }).boundingBox())!;
    expect(reader.x).toBeGreaterThanOrEqual(list.x + list.width);
    await expect(page.locator('.article-row[aria-current="true"]')).toHaveCount(1);
  });

  test('a narrower window opens it over the list instead', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.locator('.article-title').first().click();
    await expect(page.getByRole('dialog', { name: 'Article' })).toBeVisible();
  });

  test('the sidebar is always open from 1000 px, and behind a button under it', async ({ page }) => {
    await expect(page.locator('.dl-sidebar')).toBeVisible();
    await page.setViewportSize({ width: 820, height: 1180 });
    await expect(page.locator('.dl-shell > .dl-sidebar')).toHaveCount(0);
    await page.getByRole('button', { name: 'Open sidebar' }).click();
    const sidebar = page.getByRole('dialog');
    await sidebar.getByRole('button', { name: /^The Verge/ }).click();
    await expect(sidebar).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('The Verge');
  });
});

test.describe('reading on', () => {
  const open = (page: Page) => page.getByRole('region', { name: 'Article', exact: true }).or(page.getByRole('dialog', { name: 'Article' }));

  test('the arrow keys go to the next article and back, and stop at the ends', async ({ page }) => {
    await articlesAre(page, [article(1), article(2)]);
    await page.reload();
    await page.locator('.article-title').first().click();
    const title = open(page).getByRole('heading', { level: 1 });
    await expect(title).toHaveText(article(1).title);
    await page.keyboard.press('ArrowLeft');
    await expect(title).toHaveText(article(1).title);
    await page.keyboard.press('ArrowRight');
    await expect(title).toHaveText(article(2).title);
    await page.keyboard.press('ArrowRight');
    await expect(title).toHaveText(article(2).title);
    await page.keyboard.press('ArrowLeft');
    await expect(title).toHaveText(article(1).title);
  });

  test('there is a button for it, and none after the last one', async ({ page, isMobile }) => {
    await articlesAre(page, [article(1), article(2)]);
    await page.reload();
    await page.locator('.article-title').first().click();
    const next = open(page).getByRole('button', { name: 'Next article' });
    await next.click();
    await expect(open(page).getByRole('heading', { level: 1 })).toHaveText(article(2).title);
    if (isMobile) await expect(next).toHaveCount(0);
    else await expect(next).toBeDisabled();
  });

  test('the next page of the list is there before the last article', async ({ page }) => {
    await page.locator('.article-title').first().click();
    for (let i = 2; i <= 12; i++) {
      // Reading on asks for page two three articles before the end; it has to be in by the one
      // before the last (a person reads for seconds, this test for milliseconds).
      if (i === 10) await expect(page.locator('.article-title', { hasText: article(11).title })).toBeAttached();
      await page.keyboard.press('ArrowRight');
      await expect(open(page).getByRole('heading', { level: 1 })).toHaveText(article(i).title);
    }
  });
});

test('the tools of the list sit beside its name, and stay when it scrolls', async ({ page }) => {
  const tools = page.getByRole('toolbar', { name: 'List' });
  for (const name of ['Search', 'Refresh', 'Mark all read']) await expect(tools.getByRole('button', { name })).toBeVisible();
  const [h, t] = [(await page.getByRole('heading', { level: 1 }).first().boundingBox())!, (await tools.boundingBox())!];
  expect(Math.abs(h.y + h.height / 2 - (t.y + t.height / 2))).toBeLessThan(8);
  await page.locator('.article-row').last().scrollIntoViewIfNeeded();
  await expect(tools).toBeInViewport({ ratio: 1 });
});

test('an old link to the stats still opens them', async ({ page }) => {
  await mockAdmin(page);
  await visit(page, 'stats');
  await expect(page.locator('.histogram')).toBeVisible();
});

test('a page that breaks says so instead of going blank', async ({ page }) => {
  let broken = true;
  await page.route('**/api/v1/articles?*', (r) => (broken ? r.fulfill({ json: { articles: [{ id: 1 }], next_offset: null } }) : r.fallback()));
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('This page stopped working');
  broken = false;
  await page.getByRole('button', { name: 'Load again' }).click();
  await expect(page.locator('.article-row').first()).toBeVisible();
});
