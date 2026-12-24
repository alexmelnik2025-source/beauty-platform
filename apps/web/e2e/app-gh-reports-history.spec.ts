import { expect, test, type Route } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { formatPrice } from '../../mobile-business/src/day';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app.server.close());

function emptyReport(url: URL, own: boolean) {
  return {
    from: url.searchParams.get('from'),
    to: url.searchParams.get('to'),
    scope: own ? 'own' : 'location',
    location: { currency: 'PLN' },
    totals: {
      visits: 0,
      paid: 0,
      revenueGrosze: 0,
      averageTicketGrosze: 0,
      completed: 0,
      upcoming: 0,
      noShow: 0,
      cancelledByClient: 0,
      cancelledBySalon: 0,
      clients: 0,
      newClients: 0,
      online: 0,
    },
    staff: [],
    weekdays: [],
    days: [],
    payments: [],
    busyHours: [],
    topClients: [],
    unbookedServices: [],
    tips: { totalGrosze: 0, staff: [] },
    products: { totalGrosze: 0 },
    writeOffs: { quantity: 0 },
    deliveries: { quantity: 0 },
    stocktakes: { missingQuantity: 0, extraQuantity: 0 },
    idleProducts: { items: [] },
    giftVouchers: { sold: 0, payments: 0, activeBalanceGrosze: 0, expired: 0 },
    discounts: { totalGrosze: 0 },
    tillCloses: { days: [] },
    leadTime: { visits: 0 },
    cancelNotice: { cancelled: 0 },
    channels: { online: 0 },
    occupancy: { staff: [] },
    rebooking: { clients: 0 },
    newcomers: { clients: 0 },
    returnInterval: { intervals: 0 },
    marketing: { clients: 0 },
  };
}

for (const locale of ['pl', 'en'] as const) {
  test.describe(locale, () => {
    test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale });
    const t = DICTIONARIES[locale];
    for (const role of ['owner', 'staff'] as const) {
      test(role + ' keeps the selected report after a late response', async ({ page }) => {
        await installAuditSession(page, role, { viewOwnEarnings: true });
        await page.clock.setFixedTime(new Date('2026-11-18T12:00:00Z'));
        const own = role === 'staff';
        // Model a transport that still delivers a response after cancellation. The ID scenario
        // separately verifies that an ordinary browser fetch is actually aborted.
        await page.addInitScript(() => {
          const fetch = window.fetch;
          window.fetch = (input, init) => {
            const url = new URL(input instanceof Request ? input.url : input, location.href);
            if (url.pathname.endsWith('/reports') && url.searchParams.get('from') === '2026-10-01')
              return fetch(input, { ...init, signal: null });
            return fetch(input, init);
          };
        });
        let delayed: Route | undefined;
        await page.route('**' + auditBase + '/reports?*', async (route) => {
          const url = new URL(route.request().url());
          const report = emptyReport(url, own);
          if (report.from === '2026-10-01') {
            delayed = route;
            return;
          }
          if (report.from === '2026-10-20') {
            const row = {
              id: 'me',
              displayName: 'Anna',
              completed: 1,
              noShow: 0,
              paid: 1,
              revenueGrosze: 999,
              cancelledByClient: 0,
              cancelledBySalon: 0,
              commissionPercent: 12.5,
              commissionGrosze: 125,
            };
            await route.fulfill({
              json: {
                ...report,
                totals: {
                  ...report.totals,
                  visits: 1,
                  paid: 1,
                  completed: 1,
                  revenueGrosze: 999,
                  averageTicketGrosze: 999,
                },
                services: [],
                categories: [],
                staff: [row],
                tips: {
                  totalGrosze: 7,
                  staff: [{ id: row.id, displayName: row.displayName, visits: 1, tipsGrosze: 7 }],
                },
              },
            });
            return;
          }
          await route.fulfill({ json: report });
        });
        await page.goto(app.url);
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
        await button(t.reports.open).click();
        await scaleAuditText(
          page,
          page.getByRole('heading', { name: t.reports.title, exact: true }),
        );
        await expectAuditTextFits(page.getByText(t.reports.empty, { exact: true }));
        await button(t.reports.custom).click();
        await button(t.reports.lastMonth).click();
        await expect.poll(() => !!delayed).toBe(true);
        await button(t.reports.custom).click();
        await button(t.reports.last30).click();
        await page.getByTestId('report-open-team').click();
        const payout = page.getByTestId('report-payout');
        const total = fill(t.reports.payoutTotal, { amount: formatPrice(132, 'PLN', locale) });
        await expect(payout).toHaveText(total);
        const response = page.waitForResponse((r) => r.url() === delayed!.request().url());
        await delayed!.fulfill(
          own ? { status: 500 } : { json: emptyReport(new URL(delayed!.request().url()), own) },
        );
        await (await response).finished();
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
        );
        await expect(
          page.getByRole('heading', { level: 1, name: t.team.title, exact: true }),
        ).toBeVisible();
        await expect(page.getByRole('alert')).toHaveCount(0);
        await expect(payout).toHaveText(total);
        await expectAuditTextFits(payout);
        await expect(button(t.reports.commissionsSet)).toHaveCount(own ? 0 : 1);
        await expect(page.getByText(t.reports.ownHint, { exact: true })).toHaveCount(own ? 1 : 0);
        await button('‹ ' + t.reports.title).click();
        await button(t.reports.custom).click();
        await expect(button(t.reports.last30)).toHaveAttribute('aria-pressed', 'true');
      });
    }
  });
}

test('owner exports the selected period and sees export errors even without visits', async ({
  page,
}) => {
  const t = DICTIONARIES.pl;
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date('2026-11-18T12:00:00Z'));
  await page.route('**' + auditBase + '/reports?*', (route) =>
    route.fulfill({ json: emptyReport(new URL(route.request().url()), false) }),
  );
  const csv = '\uFEFFOsoba;Uwagi;Kwota\r\n"Łucja; Żuk";"Dwa ""słowa""";\r\n';
  let delayed: Route | undefined;
  await page.route('**' + auditBase + '/reports/payout-csv?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('from') === '2026-11-01') {
      delayed = route;
      return;
    }
    expect(Object.fromEntries(params)).toEqual({
      from: '2026-10-01',
      to: '2026-10-31',
      locale: 'pl',
    });
    return route.fulfill({ contentType: 'text/csv;charset=utf-8', body: csv });
  });
  const downloads: string[] = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  await page.goto(app.url);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await button(t.reports.open).click();
  await page.getByTestId('report-open-files').click();
  await button(t.reports.payoutCsv).click();
  await expect.poll(() => !!delayed).toBe(true);
  await button('‹ ' + t.reports.title).click();
  await button(t.reports.custom).click();
  await button(t.reports.lastMonth).click();
  await expect(page.getByText(t.reports.empty, { exact: true })).toBeVisible();
  await delayed!.fulfill({ contentType: 'text/csv', body: 'old' });
  await page.getByTestId('report-open-files').click();
  const next = page.waitForEvent('download', (d) => d.suggestedFilename().includes('2026-10-01'));
  await button(t.reports.payoutCsv).click();
  const file = await next;
  expect(await readFile((await file.path())!)).toEqual(Buffer.from(csv));
  expect(downloads).toEqual(['payout-2026-10-01-2026-10-31.csv']);
  await page.route('**' + auditBase + '/reports/payout-csv?*', (route) =>
    route.abort('internetdisconnected'),
  );
  await button(t.reports.payoutCsv).click();
  await expect(page.getByRole('alert').filter({ hasText: t.offline.title })).toBeVisible();
});

test('repeated history entries and a repeated cursor finish the list', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const entry = (id: string) => ({
    id,
    entityName: id,
    action: 'service.created',
    at: '2026-11-18T10:00:00Z',
  });
  await page.route('**/v1/organizations/org/audit-log*', (route) => {
    const older = new URL(route.request().url()).searchParams.has('before');
    return route.fulfill({
      json: { items: (older ? ['New', 'Old', 'Old'] : ['New', 'New']).map(entry), next: 'older' },
    });
  });
  const t = DICTIONARIES.pl;
  await page.goto(app.url);
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await page.getByRole('button', { name: t.history.open, exact: true }).click();
  const rows = page.getByRole('listitem');
  await expect(rows).toHaveCount(1);
  const more = page.getByRole('button', { name: t.history.more, exact: true });
  await more.click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toHaveAccessibleName(/Old/);
  await expect(more).toHaveCount(0);
});
