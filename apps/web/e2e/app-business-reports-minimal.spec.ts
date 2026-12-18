import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';

const preview = useAuditPreview();
const r = DICTIONARIES.pl.reports;

function emptyReport(url: URL) {
  return {
    from: url.searchParams.get('from'),
    to: url.searchParams.get('to'),
    scope: 'location',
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
    services: [],
    categories: [],
    staff: [],
    weekdays: [],
    days: [],
    payments: [],
    busyHours: [],
    topClients: [],
    unbookedServices: [],
    tips: { totalGrosze: 0, staff: [] },
    products: { totalGrosze: 0, quantity: 0, items: [], suppliers: [] },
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

for (const width of [320, 390]) {
  test.describe(`Polish reports at ${width}px`, () => {
    test.use({ viewport: { width, height: 740 }, isMobile: true, locale: 'pl-PL' });
    test('keeps the custom period in the summary, details and CSV', async ({ page }) => {
      const from = '2026-03-05';
      const to = '2026-03-12';
      await installAuditSession(page, 'owner');
      await page.clock.setFixedTime(new Date('2026-12-08T12:00:00Z'));
      await page.route('**' + auditBase + '/reports?*', (route) => {
        const base = emptyReport(new URL(route.request().url()));
        const custom = base.from === from && base.to === to;
        return route.fulfill({
          json: {
            ...base,
            totals: { ...base.totals, revenueGrosze: custom ? 17000 : 10000, visits: 1, paid: 1 },
            payouts: [],
            ownerEarningsGrosze: custom ? 17000 : 10000,
            servicesRanking: { best: [], worst: [], unsold: [] },
            series: [],
            services: [
              {
                id: 's',
                name: custom ? 'Kolor' : 'Masaż',
                completed: 1,
                revenueGrosze: custom ? 17000 : 10000,
                noShow: 0,
                cancelledByClient: 0,
                cancelledBySalon: 0,
              },
            ],
          },
        });
      });
      const csvPath = auditBase + '/reports/visits-csv';
      await page.route('**' + csvPath + '?*', (route) =>
        route.fulfill({ contentType: 'text/csv', body: 'Data;Kwota' }),
      );
      await page.goto(preview());
      await openBusinessMenu(page, r.open);
      const heading = page.getByRole('heading', { name: r.title, exact: true });
      const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const size = await fontSize();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await fontSize()).toBeCloseTo(size * 1.3, 1);
      const summary = page.getByTestId('report-summary');
      await expect(summary).toBeInViewport({ ratio: 1 });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await button(r.custom).click();
      await page.getByLabel('Od', { exact: true }).fill(from);
      await page.getByLabel('Do', { exact: true }).fill(to);
      await button(r.showReport).click();
      await expect(summary.getByText(/170,00/).first()).toBeInViewport({ ratio: 1 });
      await button(r.details).click();
      await expect(page.getByText('Kolor', { exact: true })).toBeVisible();
      await expect(page.getByText(fill(r.paidCount, { n: '1' }), { exact: true })).toBeVisible();
      const note = page.getByText(r.note, { exact: true });
      await expect(note).toBeHidden();
      await button(r.note).click();
      await expect(note).toBeVisible();
      const [request, file] = await Promise.all([
        page.waitForRequest((req) => new URL(req.url()).pathname === csvPath),
        page.waitForEvent('download'),
        button(r.csv).click(),
      ]);
      const query = new URL(request.url()).searchParams;
      expect([query.get('from'), query.get('to'), query.get('locale')]).toEqual([from, to, 'pl']);
      expect(file.suggestedFilename()).toBe(`visits-${from}-${to}.csv`);
    });
  });
}

test('the monthly summary arriving during a press keeps the 30-day shortcut and totals usable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date('2026-12-08T12:00:00Z'));
  let deliverMonth: (() => Promise<void>) | undefined;
  await page.route('**' + auditBase + '/reports?*', (route) => {
    const base = emptyReport(new URL(route.request().url()));
    const value = base.from === '2026-11-09' ? 12300 : 100;
    const respond = () =>
      route.fulfill({
        json: {
          ...base,
          series: [],
          payouts: [],
          servicesRanking: { best: [], worst: [], unsold: [] },
          writeOffs: {
            quantity: 1,
            valueGrosze: value,
            items: [{ name: 'Wosk', quantity: 1, valueGrosze: value }],
          },
          tillCloses: {
            differenceGrosze: value,
            days: [
              {
                date: base.to,
                countedCashGrosze: value,
                expectedCashGrosze: 0,
                differenceGrosze: value,
              },
            ],
          },
        },
      });
    if (base.from === '2026-12-01') deliverMonth = respond;
    else return respond();
  });
  await page.goto(preview());
  await openBusinessMenu(page, r.open);
  await expect.poll(() => !!deliverMonth).toBe(true);
  const shortcut = page.getByRole('button', { name: r.last30, exact: true });
  await shortcut.hover();
  await page.mouse.down();
  await deliverMonth!();
  await expect(page.getByTestId('report-summary')).toBeAttached();
  await page.mouse.up();
  await expect(shortcut).toHaveAttribute('aria-pressed', 'true');
  const details = page.getByRole('button', { name: r.details, exact: true });
  await expect(details).toHaveAttribute('aria-expanded', 'true');
  await details.click();
  await expect(details).toHaveAttribute('aria-expanded', 'false');
  for (const id of ['report-write-offs', 'report-till-closes']) {
    await expect(page.getByTestId(id)).toContainText(/123,00\s*zł/);
  }
});
