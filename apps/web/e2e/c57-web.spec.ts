import { test, expect } from '@playwright/test';

test.use({ timezoneId: 'UTC' });

const review = {
  id: 'r',
  customerName: 'Anna',
  rating: 5,
  visitStartAt: '2026-12-24T23:30:00Z',
  reply: null,
};
const reviews = {
  staff: [],
  services: [],
  stars: [1, 0, 0, 0, 1],
  average: 3,
  count: 2,
  unanswered: 2,
  items: [review],
  nextBefore: 'cursor',
};
const notice = {
  id: 'n',
  type: 'appointment.booked',
  organizationId: 'org',
  data: { locationId: 'a', date: '2026-12-25', time: '10:00' },
  read: false,
};

test.beforeEach(async ({ context }) => {
  let read = false;
  await context.route('**/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/read')) read = true;
    const responses: Record<string, unknown> = {
      '/v1/auth/refresh': { accessToken: 'mock' },
      '/v1/me': { user: { id: 'u', name: 'Alex' }, organizations: [{ id: 'org' }] },
      '/v1/organizations/org/locations': ['a', 'b'].map((id) => ({
        id,
        name: id,
        timezone: 'Europe/Warsaw',
      })),
      '/v1/organizations/org/permissions': {
        me: { role: 'owner', access: 'owner', permissions: {} },
      },
      '/v1/me/notifications/read': {},
      '/v1/me/notifications/unread-count': { unread: read ? 0 : 1 },
      '/v1/me/notifications': [{ ...notice, read }],
      '/v1/organizations/org/locations/a/reviews': reviews,
      '/v1/organizations/org/locations/a/review-settings': { enabled: true, requestHours: 1 },
      '/v1/organizations/org/locations/a/waitlist': {
        items: [
          {
            id: 'w',
            date: '2026-12-25',
            name: 'Anna',
            email: 'anna@example.org',
            createdAt: review.visitStartAt,
            status: 'waiting',
          },
        ],
      },
    };
    const json = responses[path];
    await route.fulfill({ status: json === undefined ? 503 : 200, json: json ?? {} });
  });
});

for (const section of ['reviews', 'waitlist']) {
  test(section + ' clears private data when the next salon fails to load', async ({ page }) => {
    await page.goto('/pl/app/' + section);
    await expect(page.getByText('Anna', { exact: true })).toBeVisible();
    const failed = page.waitForResponse((r) => r.url().endsWith('/b/' + section));
    await page.locator('.sidebar select').selectOption('b');
    await failed;
    await expect(page.locator('main')).not.toContainText('Anna', { timeout: 3000 });
  });
}

test('marking all read updates the feed and bell in another tab', async ({ page, context }) => {
  const other = await context.newPage();
  for (const tab of [page, other]) {
    await tab.goto('/pl/app/notifications');
    await expect(tab.locator('.bell .badge')).toHaveText('1');
    await expect(tab.locator('.notice-row')).toBeVisible();
  }
  await page.getByRole('button', { name: 'Oznacz wszystkie jako przeczytane' }).click();
  for (const tab of [page, other]) {
    await expect(tab.locator('.notice-row.is-read')).toHaveCount(1, { timeout: 3000 });
    await expect(tab.locator('.bell .badge')).toHaveCount(0, { timeout: 3000 });
  }
});

test('notifications never open a different salon calendar', async ({ page }) => {
  await page.route('**/me/notifications?*', (route) =>
    route.fulfill({
      json: [
        { ...notice, type: 'appointment.awaiting_approval', appointmentId: null },
        { ...notice, id: 'b', data: { ...notice.data, locationId: 'b' } },
        { ...notice, id: 'c', organizationId: 'other' },
      ],
    }),
  );
  await page.goto('/pl/app/notifications');
  await expect(page.locator('.notice-row')).toHaveCount(3);
  await expect(page.locator('.notice-row a')).toHaveCount(1, { timeout: 3000 });
  await expect(page.locator('.notice-row a')).toHaveAttribute(
    'href',
    '/pl/app/calendar?date=2026-12-25',
  );
});

test('reply survives a network failure and leaves the unanswered list after retry', async ({
  page,
}) => {
  let sends = 0;
  await page.route('**/reviews/r/reply', (route) =>
    ++sends === 1 ? route.abort() : route.fulfill({ json: { ...review, reply: 'Thanks' } }),
  );
  await page.goto('/pl/app/reviews');
  await page.getByText('Bez odpowiedzi (2)').click();
  await page.getByText('Odpowiedz', { exact: true }).click();
  const input = page.locator('.review-reply-form textarea');
  await input.fill('Thanks');
  const submit = page.getByText('Opublikuj odpowiedź');
  await submit.click();
  await expect(submit).toHaveAttribute('aria-describedby', /error/);
  await expect(input).toHaveValue('Thanks');
  await submit.dblclick();
  await expect(input).toHaveCount(0);
  expect(sends).toBe(2);
  await expect(page.getByText('Anna', { exact: true })).toHaveCount(0, { timeout: 3000 });
  await expect(page.getByText('Bez odpowiedzi (1)')).toBeVisible();
});

test('load more does not repeat a review at the page boundary', async ({ page }) => {
  await page.route('**/reviews?before=*', (route) =>
    route.fulfill({
      json: {
        ...reviews,
        items: [review, { ...review, id: 's', customerName: 'Jan' }],
        nextBefore: null,
      },
    }),
  );
  await page.goto('/pl/app/reviews');
  await page.getByText('Pokaż więcej', { exact: true }).click();
  await expect(page.getByText('Jan', { exact: true })).toBeVisible();
  await expect(page.getByText('Anna', { exact: true })).toHaveCount(1, { timeout: 3000 });
});

test('late pagination cannot replace a newer rating filter', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/reviews?before=*', async (route) => {
    await pending;
    await route.fulfill({
      json: { ...reviews, items: [{ ...review, id: 's', customerName: 'Jan' }], nextBefore: null },
    });
  });
  await page.route('**/reviews?rating=1', (route) =>
    route.fulfill({
      json: {
        ...reviews,
        items: [{ ...review, id: 't', rating: 1, customerName: 'Ola' }],
        nextBefore: null,
      },
    }),
  );
  await page.goto('/pl/app/reviews');
  const request = page.waitForRequest('**/reviews?before=*');
  await page.getByText('Pokaż więcej', { exact: true }).click();
  await request;
  await page.getByText('★ 1 (1)').click();
  await expect(page.getByText('Ola')).toBeVisible();
  const response = page.waitForResponse('**/reviews?before=*');
  release();
  await (await response).finished();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect(page.getByText('Ola')).toBeVisible({ timeout: 3000 });
});

test('confirmed read survives a failed refresh', async ({ page }) => {
  await page.goto('/pl/app/notifications');
  await expect(page.locator('.bell .badge')).toHaveText('1');
  await expect(page.locator('.notice-row')).toBeVisible();
  await page.route('**/notifications/unread-count', (route) => route.abort());
  await page.route('**/me/notifications?*', (route) => route.abort());
  await page.getByRole('button', { name: 'Oznacz wszystkie jako przeczytane' }).click();
  await expect(page.locator('.bell .badge')).toHaveCount(0, { timeout: 3000 });
  await expect(page.locator('.notice-row.is-read')).toHaveCount(1);
});

test('keyboard navigation and salon dates at 320px with large text', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/pl/app/reviews');
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  await expect(page.locator('main')).toContainText('25 gru 2026');
  const bell = page.locator('.bottom-nav a[href$="/notifications"]');
  await bell.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.notice-row')).toBeVisible();
  await page.locator('.bottom-nav a[href$="/more"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.more-list').first()).toBeVisible();
  await page.goto('/pl/app/waitlist');
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  let removes = 0;
  await page.route('**/waitlist/w/remove', (route) => {
    removes++;
    return route.fulfill({ json: {} });
  });
  await page.getByText('Usuń z listy', { exact: true }).click();
  await page.getByText('Tak, usuń').dblclick();
  await expect(page.getByRole('status')).toContainText('Anna');
  expect(removes).toBe(1);
});

test('a specialist cannot open the waitlist from the menu or a direct URL', async ({ page }) => {
  await page.route('**/org/permissions', (route) =>
    route.fulfill({ json: { me: { role: 'staff', access: 'specialist', permissions: {} } } }),
  );
  let requests = 0;
  await page.route('**/locations/a/waitlist', (route) => {
    requests++;
    return route.abort();
  });
  await page.goto('/pl/app/reviews');
  await expect(page.getByText('Anna', { exact: true })).toBeVisible();
  await expect(page.locator('a[href$="/waitlist"]')).toHaveCount(0);
  await page.goto('/pl/app/waitlist');
  await expect(page).toHaveURL(/\/pl\/app\/calendar/);
  expect(requests).toBe(0);
});

test('a refused reply keeps the draft for the manager', async ({ page }) => {
  await page.route('**/reviews/r/reply', (route) =>
    route.fulfill({ status: 409, json: { error: { code: 'CONFLICT' } } }),
  );
  await page.goto('/pl/app/reviews');
  await page.getByText('Odpowiedz', { exact: true }).click();
  const input = page.locator('.review-reply-form textarea');
  await input.fill('Thanks');
  await page.getByText('Opublikuj odpowiedź').click();
  await expect(page.locator('.review-reply-form [role=alert]')).toBeVisible();
  await expect(input).toHaveValue('Thanks');
});
