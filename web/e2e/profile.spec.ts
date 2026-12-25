import { expect, test } from '@playwright/test';
import { openApp, visit } from './fixtures';

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await visit(page, 'settings/profile');
});

test('what you like starts with the evidence, not the text', async ({ page }) => {
  await expect(page.getByText('Built from 34 articles you liked and 4 you disliked, plus the topics you chose.')).toBeVisible();
  await expect(page.getByText('More formula-1')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'What you like' })).toHaveValue(/rockets/);
});

test('a new token is shown once and never in the list', async ({ page }) => {
  await expect(page.getByText('Old phone')).toBeVisible();
  await expect(page.getByText('bn_')).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Device name' }).fill('iPhone');
  await page.getByRole('button', { name: 'Create token' }).click();
  await expect(page.locator('.token-value')).toHaveText('bn_brand-new-value');
});

test('removing a device asks first', async ({ page }) => {
  await page.getByRole('button', { name: 'Remove Old phone' }).click();
  const sent = page.waitForRequest((r) => r.url().endsWith('/me/tokens/7/revoke'));
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove device' }).click();
  await sent;
});

for (const ok of [true, false]) {
  test(`changing the password ${ok ? 'says it worked' : 'says why it failed'}`, async ({ page }) => {
    if (!ok) await page.route('**/api/v1/me/password', (r) => r.fulfill({ status: 400, json: { error: 'Current password is wrong.', status: 400 } }));
    await page.getByLabel('Current password').fill('old');
    await page.getByLabel('New password', { exact: true }).fill('a-new-password');
    await page.getByLabel('Repeat the new password').fill('a-new-password');
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByText(ok ? 'Changed your password.' : 'Current password is wrong.')).toBeVisible();
  });
}

test('a topic can be hidden, normal or more', async ({ page }) => {
  const crypto = page.getByRole('group', { name: 'Show crypto' });
  await expect(crypto.getByRole('button', { name: 'Hide' })).toHaveAttribute('aria-pressed', 'true');
  await crypto.getByRole('button', { name: 'More' }).click();
  await expect(crypto.getByRole('button', { name: 'More' })).toHaveAttribute('aria-pressed', 'true');
  const cleared = page.waitForRequest((r) => r.url().includes('/topics/crypto/stance'));
  await crypto.getByRole('button', { name: 'Normal' }).click();
  await cleared;
});
