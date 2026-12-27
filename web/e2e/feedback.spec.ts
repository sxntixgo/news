import { expect, test, type Page } from '@playwright/test';
import { openApp, visit } from './fixtures';

// The Feedback button: hidden until the server has FEEDBACK_URL and FEEDBACK_KEY (faked here),
// then a sidebar action (a row in Settings on a phone) opening the kit's dialog.

async function feedbackOn(page: Page, sent: string[]) {
  await page.route('**/api/v1/feedback', async (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: { enabled: true } });
    sent.push(r.request().postData() ?? '');
    return r.fulfill({ status: 201, json: { ok: true } });
  });
}

test('no Feedback button while the server has none set up', async ({ page }) => {
  await openApp(page);
  await expect(page.getByRole('button', { name: 'Feedback' })).toHaveCount(0);
  await visit(page, 'settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send feedback' })).toHaveCount(0);
});

test('sends feedback: the sidebar, or Settings on a phone', async ({ page }, info) => {
  const sent: string[] = [];
  await openApp(page);
  await feedbackOn(page, sent);
  await page.reload();
  await page.waitForSelector('.article-row');
  if (info.project.name === 'desktop') {
    await page.getByRole('button', { name: 'Feedback' }).click();
  } else {
    await visit(page, 'settings');
    await page.getByRole('button', { name: 'Send feedback' }).click();
  }
  const dialog = page.getByRole('dialog', { name: 'Send feedback' });
  await dialog.getByLabel('Your feedback').fill('Too many duplicates');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog.getByText('Your feedback was sent.')).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain('Too many duplicates');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);
});
