import { test, expect, type Page } from '@playwright/test';

test.use({ timezoneId: 'America/New_York', viewport: { width: 320, height: 800 } });
const instant = '2026-12-24T23:30:00Z';
const client = {
  id: 'one',
  name: 'Anna Test',
  phone: '+48600100200',
  email: 'anna@example.org',
  birthday: '12-25',
  locale: 'en',
  version: 3,
  note: 'Note',
  tags: ['VIP'],
  marketingConsent: null,
  summary: { firstVisitAt: instant, lastVisitAt: instant },
  visits: [
    {
      id: 'v',
      locationId: 'salon',
      start: instant,
      status: 'completed',
      serviceName: 'Cut',
      staffName: 'Alex',
    },
  ],
  products: {
    purchases: [
      { appointmentId: 'v', name: 'Gel', start: instant, totalGrosze: 100, currency: 'PLN' },
    ],
    totals: [],
  },
};
async function open(page: Page, opts: { restricted?: boolean; query?: string } = {}) {
  await page.clock.setFixedTime(new Date(instant));
  const org = { id: 'org', name: 'Salon' };
  const location = { id: 'salon', name: 'Salon', timezone: 'Europe/Warsaw', currency: 'PLN' };
  const me = {
    role: opts.restricted ? 'staff' : 'owner',
    permissions: {
      frontDesk: true,
      viewClientContacts: !opts.restricted,
      viewClientNotes: !opts.restricted,
    },
  };
  const row = opts.restricted
    ? { ...client, phone: null, email: null, birthday: null, note: null, tags: null }
    : client;
  await page.route('**/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.split('/').pop()!;
    const data: Record<string, unknown> = {
      refresh: { accessToken: 'test' },
      me: {
        user: { name: 'Owner' },
        organizations: [org],
        name: 'Owner',
        email: 'owner@example.org',
      },
      permissions: { me },
      locations: [location],
      customers: [row],
      one: row,
      tags: { tags: [] },
      segments: {},
    };
    if (!(path in data) || (path === 'one' && !route.request().url().includes('/customers/')))
      return route.fulfill({ status: 404, json: {} });
    return route.fulfill({ json: data[path] });
  });
  await page.goto('/en/app/clients' + (opts.query ?? ''));
  await expect(page.locator('.list-row').first()).toBeVisible();
}
test('today is the salon birthday even when the computer is a day behind', async ({ page }) => {
  await open(page, { query: '?birthdays=1' });
  await expect(page.locator('.list-row')).toContainText('today');
});
test('visit history, summary and purchases use the salon day', async ({ page }) => {
  await open(page);
  await page.locator('.list-row').click();
  for (const selector of [
    '.history:first-of-type',
    '[data-testid="client-summary"]',
    '[data-testid="client-products"]',
  ]) {
    await expect.soft(page.locator(selector).first()).toContainText(/25 Dec 2026|Dec 25, 2026/);
  }
});
for (const number of ['00 48 600 100 200', '+ 4 8 600 100 200']) {
  test(
    'replacing a spaced country code preserves the subscriber number ' + number,
    async ({ page }) => {
      await open(page);
      await page.locator('.list-row').click();
      await page.locator('input[type=tel]').fill(number);
      await page.locator('.phone-field select').selectOption('DE');
      await expect(page.locator('input[type=tel]')).toHaveValue('+49 600 100 200');
    },
  );
}
test('reception can edit a name without sending hidden contacts or clearing notes', async ({
  page,
}) => {
  await open(page, { restricted: true });
  await page.locator('.list-row').click();
  await page.locator('input[name=name]').fill('Edited');
  await expect(page.locator('input[type=tel]')).toHaveCount(0);
  const patch = page.waitForRequest((r) => r.method() === 'PATCH');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await patch).postDataJSON()).toEqual({ version: 3, name: 'Edited', locale: 'en' });
});
test('a conflict keeps the draft and identifies a changed client profile', async ({ page }) => {
  await open(page);
  await page.locator('.list-row').click();
  const name = page.locator('input[name=name]');
  await name.fill('Edited');
  await page.route('**/customers/one', (route) =>
    route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } }),
  );
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(name).toHaveValue('Edited');
  await expect(page.locator('#client-save-error')).toContainText('Reload the profile');
});
for (const more of [false, true]) {
  test(
    'a late ' + (more ? 'second page' : 'search') + ' cannot replace the latest results',
    async ({ page }) => {
      await open(page);
      const rows = page.locator('.list-row');
      const search = page.getByRole('searchbox');
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const clients = Array.from({ length: 5000 }, (_, i) => ({
        ...client,
        id: String(i),
        name: 'Client ' + i,
      }));
      await page.route('**/customers?*', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.get('search') === 'Anna')
          return route.fulfill({ json: [{ ...client, name: 'Anna New' }] });
        const start = Number(params.get('offset'));
        if (!more || start) await gate;
        await route.fulfill({ json: clients.slice(start, start + Number(params.get('limit'))) });
      });
      const delayed = page.waitForRequest((r) =>
        r.url().includes(more ? 'offset=100' : 'search=A'),
      );
      await search.fill('A');
      if (more) {
        await expect(rows).toHaveCount(100);
        await page.getByText('Show more clients').click();
      }
      const request = await delayed;
      await search.fill('Anna');
      await expect(rows).toHaveText([/Anna New/]);
      release();
      await (await request.response())?.finished();
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await expect(rows).toHaveText([/Anna New/]);
    },
  );
}
test('erasure removes the old list even when the refresh fails', async ({ page }) => {
  await open(page, { query: '?open=one' });
  await page.route('**/customers/one/anonymize', (route) => route.fulfill({ json: {} }));
  await page.route('**/customers?*', (route) => route.fulfill({ status: 503, json: {} }));
  await page.getByText('Erase client data', { exact: true }).click();
  await page.getByText('Yes, erase the data').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Anna Test')).toHaveCount(0);
  await expect(page).not.toHaveURL(/open=one/);
});
test('CSV follows the current search at 320px with double text', async ({ page }) => {
  await open(page);
  await page.addStyleTag({ content: 'html {font-size:200% !important}' });
  await page.getByRole('searchbox').fill('Anna');
  await page.route('**/customers/export.csv?*', (route) =>
    route.fulfill({ contentType: 'text/csv', body: 'Anna' }),
  );
  const csv = page.waitForRequest((r) => r.url().includes('/export.csv'));
  const download = page.waitForEvent('download');
  await page.getByText('Export this list (CSV)').click();
  expect(new URL((await csv).url()).searchParams.get('search')).toBe('Anna');
  expect((await download).suggestedFilename()).toMatch(/\.csv$/);
});
test('erasure clears a phone search and Back cannot restore it', async ({ page }) => {
  await open(page);
  const search = page.getByRole('searchbox');
  const result = page.waitForResponse((r) => r.url().includes('search='));
  await search.fill(client.phone);
  await result;
  await page.locator('.list-row').click();
  await page.route('**/customers/one/anonymize', (route) => route.fulfill({ json: {} }));
  await page.route('**/customers?*', (route) => route.fulfill({ json: [] }));
  await page.getByText('Erase client data', { exact: true }).click();
  await page.getByText('Yes, erase the data').click();
  await expect(search).toHaveValue('');
  await page.goto('/en/app/clients?sort=recent');
  await page.goBack();
  await expect(search).toHaveValue('');
  await expect(page.getByText('Anna Test')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('reviews a specific phone-only card before merging it into the email card', async ({
  page,
}) => {
  await open(page);
  const confirmation = {
    sourceId: 'two',
    targetId: client.id,
    sourceVersion: 1,
    targetVersion: 3,
    phone: client.phone,
    email: client.email,
  };
  const writes: unknown[] = [];
  await page.route('**/customers/one/merge', (route) => {
    if (route.request().method() === 'POST') {
      writes.push(route.request().postDataJSON());
      return route.fulfill({ json: { id: client.id } });
    }
    return route.fulfill({
      json: {
        pairs: [
          {
            keep: {
              id: client.id,
              email: client.email,
              name: client.name,
              note: 'Tea',
              vouchers: 2,
              visits: 3,
              bonuses: [{ balance: 301, currency: 'EUR' }],
            },
            move: {
              id: 'two',
              email: null,
              name: 'Anna',
              note: 'Short',
              vouchers: 0,
              visits: 1,
              bonuses: [],
            },
            confirmation,
          },
        ],
      },
    });
  });
  await page.locator('.list-row').click();
  const panel = page.getByRole('region', { name: 'Merge cards' });
  await expect(panel).toContainText('Another card has the same phone number');
  await panel.getByRole('button', { name: 'Merge cards' }).click();
  await expect(panel).toContainText('Short');
  await expect(panel).toContainText('Tea');
  await expect(panel).toContainText('3.01');
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await panel.getByRole('button', { name: 'Cancel' }).click();
  expect(writes).toEqual([]);
  await panel.getByRole('button', { name: 'Merge cards' }).click();
  await panel.getByRole('button', { name: /Confirm merge/ }).click();
  await expect(panel).toHaveCount(0);
  expect(writes).toEqual([confirmation]);
});
