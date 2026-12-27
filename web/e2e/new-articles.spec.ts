import { expect, test, type Page } from '@playwright/test';
import { ARTICLES, article, mockApi, signedIn } from './fixtures';

// New articles arrive by themselves: /status's last_pipeline_run_at moves, and a reader at rest gets
// page one again in place, while someone reading is offered it instead.

const FRESH = article(99, { title: 'A story that just came in' });

/** The app on a controlled clock, with a pipeline run and a list the test can move on. */
async function open(page: Page) {
  const state = { run: '2026-08-01T10:00:00+00:00', articles: ARTICLES };
  await page.clock.install();
  await signedIn(page);
  await mockApi(page);
  await page.route('**/api/v1/status', (r) => r.fulfill({ json: {
    high_score: [], last_poll_at: null, last_pipeline_run_at: state.run, feed_count: 2, article_counts: {},
  } }));
  await page.route('**/api/v1/articles?*', (r) => r.fulfill({ json: { articles: state.articles, next_offset: null, diagnosis: null } }));
  await page.goto('/');
  await page.waitForSelector('.article-row');
  const newRun = () => { state.run = '2026-08-01T10:30:00+00:00'; state.articles = [FRESH, ...ARTICLES]; };
  return { newRun };
}
const fresh = (page: Page) => page.locator('.article-title', { hasText: FRESH.title });

test('a reader at the top of the list gets the new articles without doing anything', async ({ page }) => {
  const { newRun } = await open(page);
  await page.clock.fastForward(120_000);
  await expect(fresh(page)).toHaveCount(0); // nothing ran: nothing changes
  newRun();
  await page.clock.fastForward(120_000);
  await expect(fresh(page)).toBeVisible();
  await expect(page.getByText('There are new articles.')).toHaveCount(0);
});

test('someone reading is offered them instead, and Show them brings them', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the reader beside the list is the desktop layout');
  const { newRun } = await open(page);
  await page.locator('.article-title').first().click();
  newRun();
  await page.clock.fastForward(120_000);
  await expect(page.getByText('There are new articles.')).toBeVisible();
  await expect(fresh(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Show them' }).click();
  await expect(fresh(page)).toBeVisible();
});

test('coming back to the tab asks at once', async ({ page }) => {
  const { newRun } = await open(page);
  newRun();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(fresh(page)).toBeVisible();
});
