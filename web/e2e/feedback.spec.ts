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

// A 1×1 PNG, as a screenshot would arrive.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('a screenshot goes along with the feedback', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the same dialog on a phone');
  const sent: string[] = [];
  await openApp(page);
  await feedbackOn(page, sent);
  await page.reload();
  await page.getByRole('button', { name: 'Feedback' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send feedback' });
  await dialog.getByLabel('Your feedback').fill('The menu is cut off');
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Add a picture' }).click();
  await (await chooser).setFiles({ name: 'menu.png', mimeType: 'image/png', buffer: PNG });
  await expect(dialog.getByRole('img', { name: 'menu.png' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog.getByText('Your feedback was sent.')).toBeVisible();
  expect(sent[0]).toContain('name="pictures"; filename="menu.png"');
});

test('an admin turns feedback on and off in Settings; the key is never shown', async ({ page }) => {
  let view = { source: 'env', enabled: false, url: '', list: '', key_set: false, available: true, unavailable_reason: '' };
  const saves: Record<string, unknown>[] = [];
  await openApp(page);
  await page.route('**/api/v1/settings/feedback', async (r) => {
    if (r.request().method() === 'POST') {
      const patch = r.request().postDataJSON() as { enabled: boolean; url: string; list: string; key?: string };
      saves.push(patch);
      view = { ...view, source: 'app', enabled: patch.enabled, url: patch.url, list: patch.list, key_set: view.key_set || !!patch.key };
    }
    return r.fulfill({ json: view });
  });
  await page.route('**/api/v1/feedback', (r) => r.fulfill({ json: { enabled: view.enabled } }));
  await page.goto('/#settings/feedback');
  const form = page.getByRole('form', { name: 'Feedback' });
  await expect(form.getByText("come from the server's environment")).toBeVisible();
  await form.getByLabel('Feedback server').fill('https://todo.example/api/v1/feedback');
  await form.getByLabel('API key').fill('todo_pat_new');
  await form.getByLabel('List').fill('News bugs');
  await form.getByRole('switch', { name: /Send feedback/ }).check();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByText('Saved. The Feedback button is on.')).toBeVisible();
  expect(saves[0]).toEqual({ enabled: true, url: 'https://todo.example/api/v1/feedback', list: 'News bugs', key: 'todo_pat_new' });
  await expect(form.getByLabel('API key')).toHaveValue('');
  await expect(form.getByLabel('API key')).toHaveAttribute('placeholder', 'Saved');

  // Off, keeping the saved key: no key in what is sent.
  await form.getByRole('switch', { name: /Send feedback/ }).uncheck();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByText('Saved. Feedback is off.')).toBeVisible();
  expect(saves[1]).toEqual({ enabled: false, url: 'https://todo.example/api/v1/feedback', list: 'News bugs' });
});

test('without FLASK_SECRET_KEY the panel explains and is read-only', async ({ page }) => {
  await openApp(page);
  await page.route('**/api/v1/settings/feedback', (r) => r.fulfill({ json: {
    source: 'off', enabled: false, url: '', key_set: false, available: false, unavailable_reason: 'Saving feedback settings in the app needs FLASK_SECRET_KEY.',
  } }));
  await page.goto('/#settings/feedback');
  const form = page.getByRole('form', { name: 'Feedback' });
  await expect(form.getByText('needs FLASK_SECRET_KEY')).toBeVisible();
  await expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();
});
