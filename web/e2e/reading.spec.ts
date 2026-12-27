import { expect, test } from '@playwright/test';
import { DETAIL, article, mockApi, inView, openFeedTree, openSearch, signedIn, visit } from './fixtures';

/**
 * The reading features the server-rendered UI has and the SPA did not:
 * search, the hidden view, dismiss-all, topic filtering, and the
 * refresh button that waits for the pipeline.
 */
test.beforeEach(async ({ page }) => {
  await signedIn(page);
  await mockApi(page);
  await page.goto('/');
  await page.waitForSelector('.article-row');
});

test('search narrows the list, and clearing it restores', async ({ page }) => {
  const before = await page.locator('.article-row').count();
  await openSearch(page);
  await page.locator('#search').fill('quantum');
  // Debounced, as the HTML one is -- a request per keystroke would hammer FTS.
  await expect(page.locator('.article-row')).toHaveCount(1);

  await page.locator('#search').fill('');
  await expect(page.locator('.article-row')).toHaveCount(before);
});

test('the hidden view asks for hidden articles', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/articles?')) asked.push(r.url());
  });
  await openFeedTree(page);
  await page.getByRole('button', { name: /^Hidden/ }).click();
  await expect.poll(() => asked.some((u) => u.includes('hidden=1'))).toBe(true);
});

test('dismiss-all clears the list, and the pile is one press away', async ({ page }) => {
  await expect(page.locator('.article-row').first()).toBeVisible();
  await page.getByRole('button', { name: 'Mark all read' }).click();

  // They leave the reading list rather than staying in it greyed out: after
  // one press those rows were most of what a reader scrolled past.
  await expect(page.locator('.article-row')).toHaveCount(0);
  await expect(page.getByText('Marked 10 articles read.')).toBeVisible();

  // Reachable, just not in the way. Nothing is fetched until it is asked for.
  const toggle = page.getByRole('button', { name: 'Show read articles' });
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(page.locator('.article-row.dismissed').first()).toBeVisible();
  await expect(page.locator('h2.pile')).toHaveText('Read');
});

test('what was marked read is its own list beside Saved and Hidden, however long the list is', async ({ page }) => {
  await page.getByRole('button', { name: 'Mark all read' }).click();
  await expect(page.locator('.article-row')).toHaveCount(0);
  await openFeedTree(page);
  await page.getByRole('button', { name: /^Read/ }).click();
  await expect(page.locator('.article-row.dismissed').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Read' }).first()).toBeVisible();
  // Nothing left to mark: these are the marked ones.
  await expect(page.getByRole('button', { name: 'Mark all read' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Show read articles' })).toHaveCount(0);
});

test('Read narrows to one feed, listing only the feeds with something read', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/v1/articles?')) asked.push(r.url()); });
  await openFeedTree(page);
  await page.getByRole('button', { name: /^Read/ }).click();
  await openFeedTree(page); // a phone goes to the list on a choice; the feeds' page has Read's rows
  const tree = page.locator('.feedtree.is-kept');
  await expect(tree.getByRole('button', { name: /^The Verge/ })).toBeVisible();
  await expect(tree.getByRole('button', { name: /^LA NACION/ })).toHaveCount(0);
  await tree.getByRole('button', { name: /^The Verge/ }).click();
  await expect.poll(() => asked.some((u) => u.includes('dismissed=1') && u.includes('feed=7'))).toBe(true);
  await expect(page.getByRole('heading', { name: /Read in The Verge/ }).first()).toBeVisible();
});

test('the dismissed pile is not fetched until it is asked for', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/articles?')) asked.push(r.url());
  });
  await page.getByRole('button', { name: 'Mark all read' }).click();
  await expect(page.getByRole('button', { name: 'Show read articles' })).toBeVisible();
  expect(asked.some((u) => u.includes('dismissed=1'))).toBe(false);

  await page.getByRole('button', { name: 'Show read articles' }).click();
  await expect.poll(() => asked.some((u) => u.includes('dismissed=1'))).toBe(true);
});

test('scrolling keeps paging the pile once it is open', async ({ page }) => {
  // Assert the requests, not a snapshot of the row count. Counting rows before
  // and after raced the sentinel: under parallel load the second page had
  // sometimes already arrived before the "before" was read, and the test then
  // demanded growth that had already happened.
  const offsets: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.endsWith('/articles') && u.searchParams.get('dismissed') === '1') {
      offsets.push(u.searchParams.get('offset') ?? '0');
    }
  });

  await page.getByRole('button', { name: 'Mark all read' }).click();
  await page.getByRole('button', { name: 'Show read articles' }).click();
  await expect(page.locator('.article-row').first()).toBeVisible();
  expect(offsets).toEqual(['0']);

  // The sentinel feeds the unread list until it runs out, then this one -- so
  // scrolling on has to keep asking for the next page of the pile.
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => { window.scrollBy(0, 4000); document.querySelector('.listpane > .scroll')?.scrollBy(0, 4000); });
    await page.waitForTimeout(200);
  }
  await expect.poll(() => offsets.length).toBeGreaterThan(1);
  // Never the same page twice: that was a real bug on WebKit.
  expect(offsets).toEqual([...new Set(offsets)]);
});

test('refresh kicks the pipeline and reloads when it finishes', async ({ page }) => {
  let stamp = '2026-08-01T10:00:00+00:00';
  await page.route('**/api/v1/status', (r) => r.fulfill({
    json: {
      high_score: [], last_poll_at: null, last_pipeline_run_at: stamp,
      feed_count: 2, article_counts: {},
    },
  }));
  let polled = false;
  await page.route('**/api/v1/poll', (r) => {
    polled = true;
    stamp = '2026-08-01T11:00:00+00:00';   // the run finished
    return r.fulfill({ json: { started: true } });
  });

  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect.poll(() => polled).toBe(true);
  // The button reports progress rather than looking inert for two minutes.
  await expect(page.getByRole('button', { name: 'Refreshing' })).toBeVisible();
});

test('refresh is offered to an admin and withheld from a plain reader', async ({ page }) => {
  // /poll is admin-only on the server; showing the button to everyone would be
  // a control that 403s, which reads as breakage rather than as a permission.
  await expect(page.getByRole('button', { name: 'Refresh' })).toBeVisible();

  await page.route('**/api/v1/me', (r) =>
    r.fulfill({ json: { id: 2, username: 'plain', role: 'user', declickbait: false, content_filter_mode: 'off' } }));
  await page.reload();
  await page.waitForSelector('.article-row');
  await expect(page.getByRole('button', { name: 'Refresh' })).toHaveCount(0);
});

test('scrolling to the end never shows the same article twice', async ({ page }) => {
  // `nextOffset` starts at 0, so if the sentinel intersects before page one
  // lands, `loadMore` appends page one to itself -- React logs duplicate keys
  // and the reader sees the same story twice. The `loading` state could not
  // prevent it (batched, so stale in the callback's closure); `inFlight` can.
  // This asserts the invariant, not the race: it is timing-dependent and does
  // not fail reliably with the guard removed.
  let first = true;
  await page.route('**/api/v1/articles?*', async (r) => {
    if (first) {
      first = false;
      await new Promise((res) => setTimeout(res, 400));
    }
    return r.fallback();
  });
  await page.reload();
  await page.waitForSelector('.article-row');

  // `page.mouse.wheel` is unsupported in mobile WebKit, and scrolling the
  // window is what the sentinel actually observes anyway.
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => { window.scrollBy(0, 4000); document.querySelector('.listpane > .scroll')?.scrollBy(0, 4000); });
    await page.waitForTimeout(200);
  }
  const titles = await page.locator('.article-row .article-title').allInnerTexts();
  expect(new Set(titles).size).toBe(titles.length);
});

test('an empty list says why, and offers the fix', async ({ page }) => {
  // A bare "Nothing to read" is how a misconfigured model went unnoticed three
  // times. The server decides the wording; the client decides where the button
  // goes.
  await page.route('**/api/v1/articles?*', (r) => r.fulfill({
    json: {
      articles: [], next_offset: null,
      diagnosis: {
        kind: 'no_feeds', title: 'No feeds yet',
        detail: 'Add a feed and the reader will start filling up.',
        action: 'Manage feeds', admin_only: true,
      },
    },
  }));
  await page.reload();
  await expect(page.locator('.dl-empty h2')).toHaveText('No feeds yet');
  // Scoped: the sidebar now has its own "Manage feeds" control with the same
  // accessible name, which is correct -- two ways to the same screen.
  await page.locator('.dl-empty').getByRole('button', { name: 'Manage feeds' }).click();
  await expect(page.getByRole('list', { name: 'Feeds' })).toBeVisible();
});

test('an admin-only diagnosis withholds the button from a plain reader', async ({ page }) => {
  await page.route('**/api/v1/me', (r) => r.fulfill({
    json: { id: 2, username: 'plain', role: 'user', must_change_password: false,
            declickbait: false, content_filter_mode: 'off' },
  }));
  await page.route('**/api/v1/articles?*', (r) => r.fulfill({
    json: {
      articles: [], next_offset: null,
      diagnosis: {
        kind: 'ollama_unreachable', title: 'Ollama is unreachable',
        detail: 'Connection refused.', action: 'Ollama settings', admin_only: true,
      },
    },
  }));
  await page.reload();
  // They still get told what is wrong -- just not a button that would 403.
  await expect(page.locator('.dl-empty h2')).toHaveText('Ollama is unreachable');
  await expect(page.getByRole('button', { name: 'Ollama settings' })).toHaveCount(0);
});

test.describe('the feed tree', () => {
  test.beforeEach(({ page }) => openFeedTree(page));
  const group = (page: import('@playwright/test').Page, name: string) => page.getByRole('group', { name, exact: true });

  test('has feeds under their folders, empty ones too, with the rest last', async ({ page }) => {
    const names = await page.locator('.feedtree [role=group]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
    expect(names).toEqual(['Argentina', 'Empty', 'Tech', 'No folder']);
    await expect(group(page, 'Tech')).toContainText('The Verge');
    await expect(group(page, 'Argentina').getByRole('button', { name: /^Argentina/ })).toContainText('120');
    // A heading, not a folder: there is nothing to ask the server for.
    await expect(group(page, 'No folder').getByRole('button', { name: /^No folder/ })).toHaveCount(0);
  });

  test('a closed folder stays closed after a reload', async ({ page }) => {
    await group(page, 'Tech').getByRole('button', { name: 'Close Tech' }).click();
    await expect(group(page, 'Tech')).not.toContainText('The Verge');
    await page.reload();
    await expect(group(page, 'Tech').getByRole('button', { name: 'Open Tech' })).toBeVisible();
    await expect(group(page, 'Tech')).not.toContainText('The Verge');
  });

  test('a folder opens all of its feeds, and a feed after it drops the folder', async ({ page }) => {
    let request = page.waitForRequest((r) => r.url().includes('folder=2'));
    await group(page, 'Tech').getByRole('button', { name: /^Tech/ }).click();
    expect((await request).url()).not.toContain('feed=');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Tech');
    await openFeedTree(page);
    request = page.waitForRequest((r) => r.url().includes('/articles?') && r.url().includes('feed=8'));
    await page.getByRole('button', { name: /^LA NACION/ }).click();
    expect((await request).url()).not.toContain('folder=');
  });

  test('Hidden lists the feeds that hide something, and one of them stays within Hidden', async ({ page }) => {
    // "Everything is under the limit" and "one feed is" are different problems.
    await page.getByRole('button', { name: /^Hidden/ }).click();
    await openFeedTree(page);
    const rows = page.locator('.is-kept .is-nested');
    await expect(rows).toHaveCount(2);
    const request = page.waitForRequest((r) => r.url().includes('hidden=1') && r.url().includes('feed='));
    await rows.first().click();
    await request;
  });
});

test('a hidden article says why, as text rather than a tooltip', async ({ page }) => {
  // The hidden list gets reviewed on a phone, where there is no hover.
  await page.route('**/api/v1/articles?*', (r) => r.fulfill({
    json: {
      articles: [article(1, { hidden: true, score: 0.12,
                              score_reason: 'Celebrity gossip, which you consistently skip.' })],
      next_offset: null, diagnosis: null,
    },
  }));
  await page.reload();
  await expect(page.locator('.hidden-reason'))
    .toHaveText('Hidden: Celebrity gossip, which you consistently skip.');
});

test('an embed renders as a card and loads nothing from a third party', async ({ page }) => {
  const external: string[] = [];
  page.on('request', (r) => {
    const host = new URL(r.url()).host;
    if (!host.includes('localhost') && !host.includes('127.0.0.1')) external.push(host);
  });
  await page.route('**/api/v1/articles/*', (r) => (r.request().method() !== 'GET'
    ? r.fallback()
    : r.fulfill({ json: { ...DETAIL, blocks: [
        { aside: null, label: null, blocks: [
          { type: 'embed', platform: 'twitter', url: 'https://twitter.com/x/status/1' }] },
      ] } })));
  await page.reload();
  await page.waitForSelector('.article-row');
  await page.locator('.article-title').first().click();
  await expect(page.locator('.embed-card')).toBeVisible();
  await expect(page.locator('.embed-card')).toContainText('Open on X');
  // The whole reason the toggle went: widgets.js was the one thing in the app
  // that ever contacted anyone else.
  expect(external, `contacted: ${external.join(', ')}`).toEqual([]);
});

test('padding is folded, never dropped', async ({ page }) => {
  await page.locator('.article-title').first().click();
  const fold = page.locator('.aside-group');
  await expect(fold.getByText('Older news rail')).toBeHidden();
  await fold.locator('summary').click();
  await expect(fold.getByText('Older news rail')).toBeVisible();
});

test('an article that fails to load can be tried again', async ({ page }) => {
  let fail = true;
  await page.route('**/api/v1/articles/*', (r) => (fail && r.request().method() === 'GET'
    ? r.fulfill({ status: 500, json: { error: 'Internal error.', status: 500 } }) : r.fallback()));
  await page.locator('.article-title').first().click();
  await expect(page.getByText('Could not load this article.')).toBeVisible();
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('The first paragraph of the body.')).toBeVisible();
});

test('a vote that fails says so', async ({ page }) => {
  await page.route('**/api/v1/articles/*/vote', (r) => r.fulfill({ status: 500, json: { error: 'x', status: 500 } }));
  await page.locator('.article-row').first().getByRole('button', { name: 'Like', exact: true }).click();
  await expect(page.getByText('Could not save your vote.')).toBeVisible();
});

test.describe('keyboard votes', () => {
  test('l likes and d dislikes the focused article', async ({ page }) => {
    // `l` existed and `d` did not, so the keyboard path could approve of things
    // and had no way to reject them -- on an app whose whole ranking is trained
    // on exactly that judgement.
    const votes: number[] = [];
    await page.route('**/api/v1/articles/*/vote', async (r) => {
      votes.push(JSON.parse(r.request().postData() || '{}').value);
      await r.fulfill({ json: article(1) });
    });

    // `j` first: focus starts at -1, and clicking a row opens the reader.
    await page.keyboard.press('j');
    await page.keyboard.press('l');
    await expect.poll(() => votes).toEqual([1]);
    await page.keyboard.press('d');
    await expect.poll(() => votes).toEqual([1, -1]);
  });

  test('dismiss-all needs Shift, so a slipped finger cannot empty the list', async ({ page }) => {
    let calls = 0;
    await page.route('**/api/v1/articles/dismiss-all', async (r) => {
      calls += 1;
      await r.fulfill({ json: { ok: true, dismissed: 3 } });
    });

    // `d` sits next to it and votes. On a bare key a mistype would clear
    // everything shown, and there is no undo.
    await page.keyboard.press('j');
    await page.keyboard.press('d');
    await page.waitForTimeout(200);
    expect(calls).toBe(0);

    await page.keyboard.press('Shift+D');
    await expect.poll(() => calls).toBe(1);
  });

  test('typing in search does not vote', async ({ page }) => {
    let voted = false;
    await page.route('**/api/v1/articles/*/vote', async (r) => {
      voted = true;
      await r.fulfill({ json: { ok: true } });
    });
    await openSearch(page);
    await page.locator('#search').fill('lockdown');
    await page.waitForTimeout(200);
    expect(voted).toBe(false);
  });

  test('the sheet lists every key', async ({ page }) => {
    // The overlay is generated from SHORTCUTS, so a key that works but is not
    // listed means the list drifted from the handlers.
    await page.keyboard.press('?');
    const sheet = page.getByRole('dialog');
    for (const k of ['d', 'Shift D', 'Esc']) await expect(sheet).toContainText(k);
    // The digest and its `w` key were removed (2026-11-18).
    await expect(sheet).not.toContainText('What you missed');
  });
});

test('the title and the summary open the article; the buttons do only their own job', async ({ page }) => {
  for (const target of ['.article-title', '.article-summary']) {
    await page.locator(`.article-row ${target}`).first().click();
    await expect(page.locator('.readertitle')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.readertitle')).toHaveCount(0);
  }
  const calls: string[] = [];
  for (const name of ['vote', 'save']) {
    await page.route(`**/api/v1/articles/*/${name}`, (r) => { calls.push(name); return r.fulfill({ json: article(1) }); });
  }
  for (const name of ['Save', 'Like', 'Dislike']) {
    await page.locator('.article-row').first().getByRole('button', { name, exact: true }).click();
  }
  await expect.poll(() => calls.toSorted()).toEqual(['save', 'vote', 'vote']);
  await expect(page.locator('.readertitle')).toHaveCount(0);
});

test('the article links to its own page, in a new tab', async ({ page }) => {
  await page.locator('.article-title').first().click();
  const link = page.getByRole('link', { name: 'Open in browser' });
  await expect(link).toHaveAttribute('href', 'https://example.com/1');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /noopener/);
});

test('no article is ever rendered twice', async ({ page }) => {
  // This failed only on WebKit, and only after an interaction that resized the
  // cards. `loadMore` read `nextOffset` off its closure; `inFlight` is cleared
  // synchronously in `finally` while `setNextOffset` is a state update that has
  // not flushed, so an IntersectionObserver firing in that window saw the
  // initial offset of 0 and appended page zero on top of page zero.
  await page.route('**/api/v1/articles?*', (r) => r.fulfill({ json: {
    articles: [article(1), article(2), article(3)],
    next_offset: null, diagnosis: null } }));
  await page.reload();
  await page.waitForSelector('.article-row');

  // Compact shrinks every card, which is what brings the sentinel into view.
  await inView(page, () => page.getByRole('switch', { name: 'Compact' }).click());
  await page.waitForTimeout(300);

  const ids = await page.locator('.article-row').evaluateAll((els) => els.map((e) => e.id));
  expect(ids).toEqual([...new Set(ids)]);
});

test.describe('the row the keyboard is on', () => {
  test('keeps its whole ring when a button in it is pressed', async ({ page }) => {
    await visit(page, 'settings/view');
    await page.getByRole('switch', { name: 'Compact' }).click();
    await visit(page, '');
    await page.keyboard.press('j');
    await page.keyboard.press('l');
    const row = page.locator('.article-row.focused');
    await expect(row.getByRole('button', { name: 'Like', exact: true })).toHaveAttribute('aria-pressed', 'true');
    // The ring is its own layer over the row, above the buttons, which are positioned.
    const layers = await row.evaluate((el) => {
      const ring = getComputedStyle(el, '::after');
      return { style: ring.outlineStyle, z: Number(ring.zIndex), clicks: ring.pointerEvents };
    });
    expect(layers).toEqual({ style: 'solid', z: 1, clicks: 'none' });
  });

  test('is never under the head of the list or the bar at the bottom', async ({ page }) => {
    const head = page.locator('.listhead');
    const dock = page.locator('.dl-dock');
    const bottom = page.viewportSize()!.height;
    const row = page.locator('.article-row.focused');
    for (let i = 0; i < 25; i++) {
      await page.locator(`#card-${i + 1}`).waitFor(); // the list comes ten at a time
      await page.keyboard.press('j');
      await expect(row).toHaveAttribute('id', `card-${i + 1}`);
      const [r, h, d] = [(await row.boundingBox())!, (await head.boundingBox())!, await dock.isVisible() ? await dock.boundingBox() : null];
      expect(r.y + r.height, `row ${i + 1}`).toBeLessThanOrEqual(d?.y ?? bottom);
      expect(r.y, `row ${i + 1}`).toBeGreaterThanOrEqual(h.y + h.height - 1);
    }
  });
});
