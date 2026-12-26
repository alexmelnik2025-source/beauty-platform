import { test, expect, type BrowserContext, type Page } from '@playwright/test';

const initial = '2026-12-01T10:00:00.000Z';
const later = '2026-12-02T10:00:00.000Z';

async function salon(context: BrowserContext, reply: string | null = null) {
  const row = {
    id: 'r',
    customerName: 'Anna',
    rating: 5,
    staffId: 's',
    visitStartAt: initial,
    updatedAt: initial,
    text: 'Original review',
    reply,
    repliedAt: reply ? initial : null,
  };
  const state = { row, writes: 0, loseResponse: false, deleted: null as URLSearchParams | null };
  await context.route('**/v1/**', async (route) => {
    const req = route.request();
    const { pathname, searchParams } = new URL(req.url());
    if (pathname.endsWith('/r/reply')) {
      const remove = req.method() === 'DELETE';
      if (remove) state.deleted = searchParams;
      const body = remove ? Object.fromEntries(searchParams) : req.postDataJSON();
      if (
        (body.expectedRepliedAt !== undefined && body.expectedRepliedAt !== row.repliedAt) ||
        (!remove &&
          body.expectedUpdatedAt !== undefined &&
          body.expectedUpdatedAt !== row.updatedAt)
      ) {
        return route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
      }
      state.writes++;
      row.reply = remove ? null : body.text;
      row.repliedAt = remove ? null : later;
      if (state.loseResponse) {
        state.loseResponse = false;
        return route.abort();
      }
      return route.fulfill({ json: row });
    }
    const responses: Record<string, unknown> = {
      '/v1/auth/refresh': { accessToken: 'mock' },
      '/v1/me': { user: { id: 'u', name: 'Alex' }, organizations: [{ id: 'org' }] },
      '/v1/organizations/org/locations': [{ id: 'a', name: 'Salon', timezone: 'Europe/Warsaw' }],
      '/v1/organizations/org/permissions': {
        me: { role: 'owner', access: 'owner', permissions: {} },
      },
      '/v1/organizations/org/locations/a/review-settings': { enabled: true, requestHours: 1 },
      '/v1/organizations/org/locations/a/reviews': {
        staff: [],
        services: [],
        stars: [0, 0, 0, 0, 1],
        average: 5,
        count: 1,
        unanswered: row.reply ? 0 : 1,
        items: searchParams.has('unanswered') && row.reply ? [] : [row],
        nextBefore: null,
      },
    };
    await route.fulfill({ json: responses[pathname] ?? {} });
  });
  return state;
}
async function draft(page: Page, text: string) {
  await page.goto('/en/app/reviews');
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await page.locator('textarea').fill(text);
}
const publish = (page: Page) => page.getByRole('button', { name: 'Publish reply' }).click();
const remove = (page: Page) => page.getByRole('button', { name: 'Remove reply' }).click();

test('two managers see the published answer and the unsent draft together', async ({
  page,
  context,
}) => {
  const state = await salon(context);
  const other = await context.newPage();
  await draft(page, 'First answer');
  await other.setViewportSize({ width: 320, height: 800 });
  await other.goto('/en/app/reviews');
  await other.addStyleTag({ content: 'html {font-size:200% !important}' });
  await other.getByText('Not answered (1)').click();
  await other.getByRole('button', { name: 'Reply', exact: true }).click();
  await other.locator('textarea').fill('Second answer');
  await publish(page);
  await expect(page.locator('.review-reply')).toContainText('First answer');
  await publish(other);
  await expect(other.locator('.review-reply')).toContainText('First answer');
  await expect(other.locator('textarea')).toHaveValue('Second answer');
  await expect(other.locator('.review-reply-form [role=alert]')).toContainText(
    'The review or reply changed',
  );
  expect(state.writes).toBe(1);
  expect(
    await other.locator('.review-reply-form').evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
});

test('a changed review keeps the draft for reconsideration', async ({ page, context }) => {
  const { row } = await salon(context);
  await draft(page, 'Draft');
  row.text = 'Corrected review';
  row.updatedAt = later;
  await publish(page);
  await expect(page.getByText(row.text)).toBeVisible();
  await expect(page.locator('textarea')).toHaveValue('Draft');
  expect(row.reply).toBeNull();
});

test('retry after losing the response writes only once', async ({ page, context }) => {
  const state = await salon(context);
  await draft(page, 'Thanks');
  state.loseResponse = true;
  await publish(page);
  await expect(page.locator('[id$="reply-send-error"]')).toBeVisible();
  await expect(page.locator('textarea')).toHaveValue('Thanks');
  await publish(page);
  await expect(page.locator('.review-reply')).toContainText('Thanks');
  expect(state.writes).toBe(1);
});

test('deletion sends both timestamps and a second tab sees the removal', async ({
  page,
  context,
}) => {
  const state = await salon(context, 'Old');
  const other = await context.newPage();
  for (const tab of [page, other]) {
    await tab.goto('/en/app/reviews');
    await expect(tab.locator('.review-reply')).toContainText('Old');
  }
  await remove(page);
  await expect(page.locator('.review-reply')).toHaveCount(0);
  await remove(other);
  await expect(other.locator('.review-reply')).toHaveCount(0);
  expect(state.writes).toBe(1);
  expect(state.deleted?.get('expectedRepliedAt')).toBe(initial);
  expect(state.deleted?.get('expectedUpdatedAt')).toBe(initial);
});
for (const changed of ['review', 'reply']) {
  test('deletion stops after a change to the ' + changed, async ({ page, context }) => {
    const state = await salon(context, 'Old');
    await page.goto('/en/app/reviews');
    await expect(page.locator('.review-reply')).toContainText('Old');
    if (changed === 'review') {
      state.row.updatedAt = later;
      state.row.text = 'Corrected';
    } else {
      state.row.repliedAt = later;
      state.row.reply = 'New';
    }
    await remove(page);
    await expect(
      page.getByText(changed === 'review' ? 'Corrected' : 'New', { exact: true }),
    ).toBeVisible();
    expect(state.writes).toBe(0);
  });
}
