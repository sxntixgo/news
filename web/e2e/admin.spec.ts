import { expect, test, type Page } from '@playwright/test';
import { asReader, mockAdmin, openApp, visit } from './fixtures';

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await mockAdmin(page);
});

const user = (page: Page, name: string) => page.getByRole('list', { name: 'Users' }).getByRole('listitem').filter({ hasText: name });
async function userAction(page: Page, name: string, action: string) {
  await page.getByRole('button', { name: `${name}, more` }).click();
  await page.getByRole('menuitem', { name: action }).click();
}

test('the command palette offers a reader nothing for admins', async ({ page }) => {
  await asReader(page);
  for (const command of ['manage users', 'your stats', 'model log', 'server settings']) {
    await page.keyboard.press('Control+k');
    await page.getByLabel('Command palette search').fill(command);
    await expect(page.getByRole('option')).toHaveCount(0);
    await page.keyboard.press('Escape');
  }
});

test.describe('users', () => {
  test.beforeEach(({ page }) => visit(page, 'settings/users'));

  test('show what they did, and which one is you', async ({ page }) => {
    await expect(user(page, 'reader')).toContainText('That is you. 34 votes, 210 read');
  });

  test('you cannot delete yourself', async ({ page }) => {
    await page.getByRole('button', { name: 'reader, more' }).click();
    await expect(page.getByRole('menuitem', { name: 'Reset password' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Delete user' })).toHaveCount(0);
  });

  test('the last admin stays an admin, in the words of the server', async ({ page }) => {
    await userAction(page, 'reader', 'Make a reader');
    await expect(page.getByRole('alert')).toContainText('last admin');
    await expect(user(page, 'reader').getByText('Admin', { exact: true })).toBeVisible();
  });

  test('a new password is shown once, and says so', async ({ page }) => {
    await userAction(page, 'guest', 'Reset password');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Reset password' }).click();
    await expect(page.getByText('temp-horse-battery')).toBeVisible();
    await expect(page.getByText('not shown again')).toBeVisible();
    await expect(user(page, 'guest')).toContainText('Must change the password');
  });

  test('deleting asks first', async ({ page }) => {
    await userAction(page, 'guest', 'Delete user');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete user' }).click();
    await expect(user(page, 'guest')).toHaveCount(0);
  });
});

test.describe('stats', () => {
  test.beforeEach(({ page }) => visit(page, 'stats'));

  test('the chart has a bar for each group, the limit, and a table with the same numbers', async ({ page }) => {
    await expect(page.locator('.histogram .bars > i')).toHaveCount(20);
    await expect(page.locator('.histogram .bars > em')).toHaveCount(1);
    await page.getByRole('group', { name: 'Show scores as' }).getByRole('button', { name: 'Table' }).click();
    await expect(page.getByRole('row', { name: '0.35 to 0.40 90' })).toBeVisible();
  });

  test('says how often the score is right, and takes the suggestion', async ({ page }) => {
    await expect(page.getByText('76%')).toBeVisible();
    await expect(page.getByText('It would agree with 84% of your votes.')).toBeVisible();
    await page.getByRole('button', { name: 'Use it' }).click();
    await expect(page.getByText('Set the limit to 0.45.')).toBeVisible();
  });

  test('a run shows how long it took and its errors', async ({ page }) => {
    // 0 articles in 0 seconds is a run that failed, not one with nothing to do.
    await expect(page.locator('.run')).toContainText('12 scored, 9 summarized, 1 error');
    await expect(page.locator('.run')).toContainText('90.0 s');
  });

  test('the limit can be set, undone and put back', async ({ page }) => {
    // Taking a suggestion that hid everything was once a one-way door.
    const sent: number[] = [];
    await page.route('**/api/v1/insights/threshold', async (r) => {
      sent.push((r.request().postDataJSON() as { threshold: number }).threshold);
      await r.fulfill({ json: { threshold: 0.35 } });
    });
    await page.getByLabel('Score limit', { exact: true }).last().fill('0.2');
    await page.getByRole('button', { name: 'Set limit' }).click();
    await expect.poll(() => sent).toEqual([0.2]);
    await page.getByRole('button', { name: 'Undo, back to 0.55' }).click();
    await expect.poll(() => sent).toEqual([0.2, 0.55]);
    // The limit already is the default here.
    await expect(page.getByRole('button', { name: 'Use the default, 0.35' })).toBeDisabled();
  });

  test('a limit that hides everything says so', async ({ page }) => {
    await page.route('**/api/v1/insights', (r) => r.fulfill({ json: {
      threshold: 0.99, threshold_default: 0.35, threshold_previous: 0.35,
      histogram: [{ lo: 0.3, hi: 0.35, n: 120 }, { lo: 0.35, hi: 0.4, n: 80 }],
      agreement: { votes: 0, agreed: 0, rate: null, likes: 0, dislikes: 0, likes_ok: 0, dislikes_ok: 0 },
      suggestion: null, per_feed: [], per_topic: [], runs: [], llm_error: 'connection refused',
      pipeline: { unscored: 0, unsummarized: 0, hidden: 200, ready: 0, total: 200 },
    } }));
    await page.reload();
    await expect(page.getByText('your list will be empty')).toBeVisible();
    await expect(page.getByText('The last run failed.')).toBeVisible();
  });
});

test.describe('the model log', () => {
  test.beforeEach(({ page }) => visit(page, 'log'));

  test('shows both sides of a call', async ({ page }) => {
    await page.locator('.calls summary').first().click();
    await expect(page.locator('.calls details').first()).toContainText('Score these articles');
    await expect(page.locator('.calls details').first()).toContainText('{"scores": []}');
  });

  test('can show only the failed calls, and why they failed', async ({ page }) => {
    await expect(page.locator('.calls details')).toHaveCount(2);
    await page.getByRole('switch', { name: 'Only failed calls' }).click();
    await expect(page.locator('.calls details')).toHaveCount(1);
    await expect(page.locator('.calls')).toContainText('connection refused');
  });

  test('an empty log still says what is waiting', async ({ page }) => {
    await page.getByRole('button', { name: 'Clear log' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Clear log' }).click();
    await expect(page.locator('.calls')).toHaveCount(0);
    await expect(page.getByText('Queue: 3 new')).toBeVisible();
  });

  test('records only when it is switched on', async ({ page }) => {
    const record = page.getByRole('switch', { name: 'Record calls' });
    await expect(record).not.toBeChecked();
    await record.click();
    await expect(record).toBeChecked();
  });
});
