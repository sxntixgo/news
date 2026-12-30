import { expect, test, type Page } from '@playwright/test';
import { PLAIN, openApp, visit } from './fixtures';

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await visit(page, 'settings/feeds');
});

const feed = (page: Page, name: string) => page.getByRole('list', { name: 'Feeds' }).getByRole('listitem').filter({ hasText: name });
async function feedAction(page: Page, name: string, action: string) {
  await page.getByRole('button', { name: `${name}, more` }).click();
  await page.getByRole('menuitem', { name: action }).click();
}

test('a feed that fails says why, and how often', async ({ page }) => {
  // One was out for 43 days and nothing showed it.
  await expect(feed(page, 'Broken')).toContainText('Failed 5 times: Name or service not known');
  await expect(feed(page, 'Broken')).toContainText('Paused');
});

// Feeds are each reader's own: a plain reader adds, sorts and unfollows them too. Pausing stops a
// feed for everyone who follows it, so that stays with an admin.
test('a reader manages their own feeds and folders, but cannot pause one', async ({ page }) => {
  await page.route('**/api/v1/me', (r) => r.fulfill({ json: PLAIN }));
  await page.reload();
  await expect(feed(page, 'The Verge')).toContainText('Tech');
  for (const name of ['Add feed', 'The Verge, more', 'Add folder', 'Delete folder Tech', 'Export feeds']) {
    await expect(page.getByRole('button', { name })).toBeVisible();
  }
  await expect(page.locator('input[type=file]')).toHaveCount(1);
  await page.getByRole('button', { name: 'The Verge, more' }).click();
  await expect(page.getByRole('menuitem', { name: 'Edit feed' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Unfollow' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Pause feed|Resume feed/ })).toHaveCount(0);
});

test('unfollowing asks first, then leaves the feed', async ({ page }) => {
  await feedAction(page, 'The Verge', 'Unfollow');
  const ask = page.getByRole('alertdialog');
  await expect(ask).toContainText('Once nobody follows it, the feed and its articles are deleted.');
  const gone = page.waitForRequest((r) => r.url().endsWith('/feeds/7') && r.method() === 'DELETE');
  await ask.getByRole('button', { name: 'Unfollow' }).click();
  await gone;
});

test('a feed you already follow says so', async ({ page }) => {
  await page.route('**/api/v1/feeds', (r) => r.request().method() === 'POST'
    ? r.fulfill({ status: 409, json: { error: 'You already follow that feed.' } })
    : r.fallback());
  await page.getByLabel('Add a feed').fill('https://example.com/feed.xml');
  await page.getByRole('button', { name: 'Add feed' }).click();
  await expect(page.getByRole('alert')).toContainText('You already follow that feed.');
});

test('exporting downloads the file with the name the server gave it', async ({ page }) => {
  await page.route('**/api/v1/feeds/opml', (r) => r.fulfill({
    headers: { 'content-disposition': 'attachment; filename="betternews-feeds-20260802.opml"' },
    body: '<opml version="2.0"><body/></opml>', contentType: 'text/x-opml',
  }));
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export feeds' }).click()]);
  expect(download.suggestedFilename()).toBe('betternews-feeds-20260802.opml');
});

test('a feed can be paused and resumed', async ({ page }) => {
  const paused = page.waitForRequest((r) => r.url().endsWith('/feeds/7/pause'));
  await feedAction(page, 'The Verge', 'Pause feed');
  await paused;
  const resumed = page.waitForRequest((r) => r.url().endsWith('/feeds/8/resume'));
  await feedAction(page, 'Broken', 'Resume feed');
  await resumed;
});

for (const [folder, id] of [['Argentina', 1], ['No folder', null]] as const) {
  test(`editing a feed moves it to ${folder}, and sends only what changed`, async ({ page }) => {
    const sent: string[] = [];
    page.on('request', (r) => { if (r.method() === 'POST') sent.push(new URL(r.url()).pathname); });
    await feedAction(page, 'The Verge', 'Edit feed');
    await expect(page.getByRole('dialog').getByRole('combobox')).toHaveValue('2');
    const moved = page.waitForRequest((r) => r.url().endsWith('/feeds/7/folder'));
    await page.getByRole('dialog').getByRole('combobox').selectOption({ label: folder });
    await page.getByRole('button', { name: 'Save feed' }).click();
    expect((await moved).postDataJSON()).toEqual({ folder_id: id });
    await expect(page.getByText('Saved The Verge.')).toBeVisible();
    expect(sent.filter((p) => p.includes('/feeds/7/'))).toEqual(['/api/v1/feeds/7/folder']);
  });
}

test('folders are added and renamed in place', async ({ page }) => {
  const added = page.waitForRequest((r) => r.url().endsWith('/api/v1/folders') && r.method() === 'POST');
  await page.getByRole('textbox', { name: 'New folder' }).fill('Travel');
  await page.getByRole('button', { name: 'Add folder' }).click();
  expect((await added).postDataJSON()).toEqual({ name: 'Travel' });

  const renamed = page.waitForRequest((r) => r.url().endsWith('/folders/2/rename'));
  const name = page.getByRole('textbox', { name: 'Name of folder Tech' });
  await name.fill('Technology');
  await name.blur();
  expect((await renamed).postDataJSON()).toEqual({ name: 'Technology' });
});

test('deleting a folder asks first and says the feeds stay', async ({ page }) => {
  await page.getByRole('button', { name: 'Delete folder Empty' }).click();
  const ask = page.getByRole('alertdialog');
  await expect(ask).toContainText('Empty');
  await expect(ask).toContainText('feeds stay');
  const deleted = page.waitForRequest((r) => r.url().endsWith('/folders/3') && r.method() === 'DELETE');
  await ask.getByRole('button', { name: 'Delete folder' }).click();
  await deleted;
});
