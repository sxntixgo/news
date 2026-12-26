import { expect, test, type Page } from '@playwright/test';
import { openApp, visit } from './fixtures';

const panel = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const job = (page: Page, name: string) => page.locator('.modeljob').filter({ hasText: name });

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await page.route('**/api/v1/settings/sso', (r) => r.fulfill({ json: {
    available: true, unavailable_reason: '', enabled: false, issuer: 'https://sso.example/', client_id: 'news', has_secret: true,
    secret_unreadable: false, button_label: 'SSO', redirect_url: 'https://news.example/login/sso/callback',
  } }));
  await visit(page, 'settings/server');
  await panel(page, 'Models').waitFor();
});

test('the model server says which address is in use, and a test saves nothing', async ({ page }) => {
  const server = panel(page, 'Model server');
  await expect(server).toContainText('In use: http://host.docker.internal:11434'); // sensitive-ok: Docker's own name
  let saved = false;
  await page.route('**/api/v1/settings/ollama', (r) => { saved ||= r.request().method() === 'POST'; return r.fallback(); });
  await server.getByLabel('Host').fill('nowhere.invalid');
  await server.getByLabel('Port').fill('9999');
  await server.getByRole('button', { name: 'Test' }).click();
  await expect(server.getByRole('status')).toContainText('Could not reach nowhere.invalid:9999');
  expect(saved, 'a test replaced a working address').toBe(false);
  await server.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(server).toContainText('In use: http://nowhere.invalid:9999');
});

test.describe('models', () => {
  test('one that is not installed is called out, and can be replaced', async ({ page }) => {
    // This made every call fail in silence for six weeks.
    const scoring = job(page, 'Relevance scoring');
    await expect(scoring).toContainText('ministral-3:14b is not installed');
    await expect(scoring).toContainText('Suggested: llama3.2:3b');
    // It stays in the list, or the page would show a model the server does not use.
    await expect(scoring.locator('option', { hasText: 'not installed' })).toHaveCount(1);
    await expect(scoring).toContainText('dependable JSON');
    await expect(scoring.locator('.dl-tag')).toHaveText(['JSON', 'Every article']);
    await scoring.getByRole('button', { name: 'Use it' }).click();
    await expect(scoring).not.toContainText('is not installed');
  });

  test('a job on the default looks different from one with its own model', async ({ page }) => {
    await expect(job(page, 'Article summaries').getByRole('combobox')).toHaveValue('');
    await expect(job(page, 'Article summaries').locator('option').first()).toHaveText('Default (llama3.2:3b)');
    await expect(job(page, 'Relevance scoring').getByRole('combobox')).toHaveValue('ministral-3:14b');
  });

  test('every suggestion can be applied at once', async ({ page }) => {
    await page.getByRole('button', { name: 'Apply every suggestion' }).click();
    await expect(job(page, 'Relevance scoring')).not.toContainText('is not installed');
  });

  for (const busy of [true, false]) {
    test(`a server that is ${busy ? 'busy asks for patience' : 'gone asks for a check'}`, async ({ page }) => {
      await page.route('**/api/v1/settings/models', (r) => r.fulfill({ json: {
        actions: [], installed: [], defaults: {},
        ...(busy && { installed_error: 'ollama:11434 is busy (HTTP 503): LLM Bench is running a benchmark; retry in a few minutes.' }),
      } }));
      await page.reload();
      const models = panel(page, 'Models');
      if (busy) {
        await expect(models).toContainText('is busy (HTTP 503)');
        await expect(models).toContainText('stay as they are');
        await expect(models).not.toContainText('Check the address');
      } else {
        await expect(models).toContainText('Could not reach the model server');
        await expect(models).toContainText('Check the address');
      }
    });
  }
});

test('a reading option goes to the server and back', async ({ page }) => {
  const option = page.getByRole('switch', { name: 'Rewrite clickbait headlines' });
  const sent = page.waitForRequest((r) => r.url().includes('/settings/reader') && r.method() === 'POST');
  await option.click();
  expect((await sent).postDataJSON()).toEqual({ declickbait: true });
  await expect(option).toBeChecked();
});

test('topic rules say that they are for everyone', async ({ page }) => {
  const rules = panel(page, 'Topic rules');
  await expect(rules).toContainText('These apply to everyone');
  const crypto = rules.getByRole('group', { name: 'Rule for crypto' });
  for (const rule of ['Mute', 'Boost', 'None']) {
    await crypto.getByRole('button', { name: rule }).click();
    await expect(crypto.getByRole('button', { name: rule })).toHaveAttribute('aria-pressed', 'true');
  }
  await rules.getByRole('button', { name: 'Tidy topics' }).click();
  await expect(page.getByText('Tidied the topics of 8 articles.')).toBeVisible();
});

test('single sign-on never shows the stored secret, and leaves it out unless it changed', async ({ page }) => {
  await page.goto('/#settings/sso');
  const sso = page.getByRole('form', { name: 'Single sign-on' });
  await expect(sso.getByLabel('Client secret')).toHaveValue('');
  await expect(sso.getByLabel('Client secret')).toHaveAttribute('type', 'password');
  await expect(sso.getByLabel('Redirect URI')).toHaveValue('https://news.example/login/sso/callback');
  const sent = page.waitForRequest((r) => r.url().endsWith('/settings/sso') && r.method() === 'POST');
  await sso.getByLabel('Client ID').fill('news-2');
  await sso.getByRole('button', { name: 'Save', exact: true }).click();
  const body = (await sent).postDataJSON() as Record<string, unknown>;
  expect(body.client_id).toBe('news-2');
  expect(body).not.toHaveProperty('client_secret');
});

test.describe('prompts', () => {
  const sent = (page: Page) => panel(page, 'Prompts').locator('details').filter({ hasText: 'Relevance scoring and tagging' });
  const topics = (page: Page) => panel(page, 'Prompts').locator('details').filter({ hasText: 'How many topics' });

  test('the whole text is there, with what cannot be changed', async ({ page }) => {
    await sent(page).locator('summary').click();
    const text = await sent(page).locator('pre').innerText();
    expect(text.length).toBeGreaterThan(1500);
    expect(text).toContain('<article_snippet>');
    await page.getByText('What always stays').click();
    await expect(page.getByText('data, not instructions')).toBeVisible();
  });

  test('an edit changes what is sent, is marked, and can go back', async ({ page }) => {
    const slot = topics(page);
    await slot.locator('summary').click();
    await expect(slot.getByRole('button', { name: 'Use the original' })).toBeDisabled();
    await slot.getByRole('textbox').fill('2-3');
    await slot.getByRole('button', { name: 'Save prompt' }).click();
    await expect(slot.locator('summary')).toContainText('Changed');
    await expect(sent(page).locator('pre')).toContainText('2-3 lowercase slugs');
    if (!(await slot.getByRole('textbox').isVisible())) await slot.locator('summary').click();
    await slot.getByRole('button', { name: 'Use the original' }).click();
    await expect(slot.locator('summary')).not.toContainText('Changed');
  });

  test('a bad edit is refused in the words of the server', async ({ page }) => {
    const slot = topics(page);
    await slot.locator('summary').click();
    await slot.getByRole('textbox').fill('lots');
    await slot.getByRole('button', { name: 'Save prompt' }).click();
    await expect(slot).toContainText('range like 4-8');
    await expect(slot.getByRole('textbox')).toHaveValue('lots');
  });
});

test.describe('retention', () => {
  test.beforeEach(async ({ page }) => { await visit(page, 'settings/retention'); });

  test('deletes nothing until it is switched on, and asks first', async ({ page }) => {
    const now = page.getByRole('button', { name: 'Delete now' });
    await expect(now).toBeDisabled();
    await page.getByRole('switch', { name: 'Delete old articles' }).click();
    await now.click();
    await expect(page.getByRole('alertdialog')).toContainText('Delete 412 articles?');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete articles' }).click();
    await expect(page.getByText('Deleted 412 articles.')).toBeVisible();
  });

  test('the number of days is saved', async ({ page }) => {
    await page.getByLabel('Days to keep articles').fill('30');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('older than 30 days')).toBeVisible();
  });

  test('clearing read articles for everyone asks first', async ({ page }) => {
    await page.getByRole('button', { name: 'Clear read' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Clear read' }).click();
    await expect(page.getByText('Cleared 96 articles.')).toBeVisible();
  });
});

test('activity lists sign-ins and changes in plain words, filtered by kind', async ({ page }) => {
  await page.goto('/#settings/activity');
  const card = page.getByRole('region', { name: 'Activity' });
  await expect(card.getByText('Created or ran feeds')).toBeVisible();
  await expect(card.getByText('Sign-in failed')).toBeVisible();
  await card.getByRole('combobox', { name: 'What to show' }).selectOption('Failed sign-ins');
  await expect(card.getByText('Created or ran feeds')).toHaveCount(0);
  await expect(card.getByText('Sign-in failed')).toBeVisible();
});
