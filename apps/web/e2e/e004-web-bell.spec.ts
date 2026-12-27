import { expect, test } from '@playwright/test';

const path = '/pl/app/notifications';
const badge = '.bell .badge';
const unread = '.notice-row:not(.is-read)';

test.beforeEach(async ({ context }) => {
  const notices = ['a', 'b', 'b'].map((locationId, i) => ({
    id: String(i),
    organizationId: 'org',
    type: 'appointment.booked',
    read: false,
    data: {
      locationId,
      date: '2026-12-25',
      time: '10:00',
      customerName: locationId === 'a' ? 'Anna' : 'Bella',
    },
  }));
  await context.route('**/v1/**', async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const locationId = searchParams.get('locationId') ?? request.postDataJSON()?.locationId;
    const items = notices.filter((n) => !locationId || n.data.locationId === locationId);
    if (pathname.endsWith('/read')) for (const item of items) item.read = true;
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
      '/v1/me/notifications': items,
      '/v1/me/notifications/unread-count': { unread: items.filter((n) => !n.read).length },
      '/v1/me/notifications/read': { updated: items.length },
    };
    const json = responses[pathname];
    await route.fulfill({ status: json === undefined ? 503 : 200, json: json ?? {} });
  });
});

test('bell and feed follow the salon immediately', async ({ page }) => {
  await page.goto(path);
  await expect(page.locator(badge)).toHaveText('1');
  await expect(page.locator(unread)).toHaveCount(1);
  await page.locator('.sidebar select').selectOption('b');
  await expect(page.locator(badge)).toHaveText('2', { timeout: 3000 });
  await expect(page.locator(unread)).toHaveCount(2);
  await expect(page.locator('.notice-row a')).toHaveCount(2);
  await expect(page.locator('main')).not.toContainText('Anna');
});

test('reading in one tab leaves the other salon unread', async ({ page, context }) => {
  const other = await context.newPage();
  await page.goto(path);
  await expect(page.locator(unread).first()).toBeVisible();
  await other.goto(path);
  await other.locator('.sidebar select').selectOption('b');
  await expect(other.getByText(/Bella/).first()).toBeVisible();
  const sent = page.waitForRequest('**/notifications/read');
  await page.getByRole('button', { name: 'Oznacz wszystkie jako przeczytane' }).click();
  expect((await sent).postDataJSON()).toMatchObject({ all: true, locationId: 'a' });
  await expect(page.locator('.notice-row.is-read')).toHaveCount(1);
  await expect(page.locator(badge)).toHaveCount(0);
  await expect(other.locator(unread)).toHaveCount(2);
  await other.reload();
  await expect(other.locator(badge)).toHaveText('2');
});

test('phone badge fits its navigation item at 320px with enlarged text', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  for (const count of [0, 9, 99, 1000]) {
    await page.route('**/notifications/unread-count*', (route) =>
      route.fulfill({ json: { unread: count } }),
    );
    await page.goto(path);
    await page.addStyleTag({ content: 'html {font-size:200% !important}' });
    const link = page.locator('.bottom-nav a[href$="/notifications"]');
    await expect(link).toBeVisible();
    const pill = link.locator('.badge');
    if (!count) {
      await expect(pill).toHaveCount(0);
      continue;
    }
    await expect(pill).toHaveText(count > 99 ? '99+' : String(count));
    expect(
      await pill.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const bounds = el.closest('a')!.getBoundingClientRect();
        return (
          rect.top >= bounds.top &&
          rect.bottom <= bounds.bottom &&
          rect.left >= bounds.left &&
          rect.right <= bounds.right &&
          el.scrollHeight <= el.clientHeight
        );
      }),
    ).toBe(true);
  }
});

test('an open feed follows a count change from another device', async ({ page }) => {
  await page.clock.install();
  await page.goto(path);
  await expect(page.locator(badge)).toHaveText('1');
  await expect(page.locator(unread)).toHaveCount(1);
  // Change the server state without sending a browser broadcast.
  await page.evaluate(async () => {
    await fetch('/v1/me/notifications/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ all: true, locationId: 'a' }),
    });
  });
  await page.clock.fastForward(31000);
  await expect(page.locator(badge)).toHaveCount(0);
  await expect(page.locator('.notice-row.is-read')).toHaveCount(1, { timeout: 3000 });
});
