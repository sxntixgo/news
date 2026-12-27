import { expect, test } from '@playwright/test';
import { openApp, openFeedTree } from './fixtures';

// The sidebar can be put away on a desktop, and has Sign out above Settings.

test.beforeEach(({ page }) => openApp(page));

test('the sidebar can be hidden, comes back from the list header, and stays as left', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has the bar at the bottom, not a sidebar');
  const sidebar = page.locator('nav.dl-sidebar');
  test.skip(!(await sidebar.isVisible()), 'the sidebar is docked from 1000px');
  await page.getByRole('button', { name: 'Hide sidebar' }).click();
  await expect(sidebar).toHaveCount(0);
  await page.reload();
  await page.waitForSelector('.article-row');
  await expect(sidebar).toHaveCount(0); // remembered
  await page.getByRole('button', { name: 'Show sidebar' }).click();
  await expect(sidebar).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show sidebar' })).toHaveCount(0);
});

test('the sidebar ends with the account: its menu has your account, Settings and Sign out', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone signs out from Settings');
  const sidebar = page.locator('nav.dl-sidebar');
  test.skip(!(await sidebar.isVisible()), 'the sidebar is docked from 1000px');
  const account = sidebar.getByRole('button', { name: /^reader: profile, settings and sign out/ });
  await expect(account).toContainText('R'); // the initials stand in for a picture
  await account.click();
  await expect(page.getByRole('menuitem')).toHaveText(['Your account', 'Settings', 'Sign out']);
  await page.getByRole('menuitem', { name: 'Your account' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your account');

  await account.click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');

  await account.click();
  const out = page.waitForRequest((r) => r.url().includes('/auth/logout') && r.method() === 'POST');
  await page.route('**/api/v1/auth/logout', (r) => r.fulfill({ json: { ok: true } }));
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await out;
});

test('All feeds folds everything under it, and Hidden and Read open their feeds', async ({ page }) => {
  await openFeedTree(page);
  const tree = page.locator('.feedtree').first();
  await expect(tree.getByRole('button', { name: /^The Verge/ })).toBeVisible();
  await page.getByRole('button', { name: 'Close All feeds' }).click();
  await expect(tree.getByRole('button', { name: /^The Verge/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open Tech' })).toHaveCount(0);
  await page.reload();
  await openFeedTree(page);
  await expect(page.getByRole('button', { name: 'Open All feeds' })).toBeVisible(); // remembered
  await page.getByRole('button', { name: 'Open All feeds' }).click();
  await expect(tree.getByRole('button', { name: /^The Verge/ })).toBeVisible();

  const kept = page.locator('.feedtree.is-kept');
  await expect(kept.getByRole('button', { name: /^LA NACION/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Open Hidden' }).click();
  await expect(kept.getByRole('button', { name: /^LA NACION/ })).toBeVisible(); // it hides 9
  await page.getByRole('button', { name: 'Close Hidden' }).click();
  await expect(kept.getByRole('button', { name: /^LA NACION/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Open Read' }).click();
  await expect(kept.getByRole('button', { name: /^The Verge/ })).toBeVisible(); // 5 read
});
