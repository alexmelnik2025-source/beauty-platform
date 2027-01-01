import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { openBusinessMenu } from './mobile-app';
import { chooseReportRange, openReportCalendar } from './report-period';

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
      await chooseReportRange(page, from, to, r.showReport);
      await expect(summary.getByText(/170,00/).first()).toBeInViewport({ ratio: 1 });
      await page.getByTestId('report-open-services').click();
      await expect(page.getByText('Kolor', { exact: true })).toBeVisible();
      await expect(page.getByText(fill(r.paidCount, { n: '1' }), { exact: true })).toBeVisible();
      const note = page.getByText(r.note, { exact: true });
      await expect(button(r.note)).toHaveCount(0);
      await expect(button('i')).toHaveCount(0);
      await expect(note).toBeVisible();
      await button('‹ ' + r.title).click();
      await page.getByTestId('report-open-files').click();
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
  await openReportCalendar(page);
  const shortcut = page.getByRole('button', { name: r.last30, exact: true });
  await shortcut.hover();
  await page.mouse.down();
  await deliverMonth!();
  await expect(page.getByTestId('report-summary')).toBeAttached();
  await page.mouse.up();
  const period = page.getByRole('button', { name: r.custom, exact: true });
  await expect(period).toHaveAttribute('aria-pressed', 'true');
  await openReportCalendar(page);
  await expect(shortcut).toHaveAttribute('aria-pressed', 'true');
  // The browser hands Escape to the sheet only after it has slid in.
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(shortcut).toHaveCount(0, { timeout: 500 });
  }).toPass();
  for (const [section, id] of [
    ['stock', 'report-write-offs'],
    ['payments', 'report-till-closes'],
  ]) {
    await page.getByTestId('report-open-' + section).click();
    await expect(page.getByTestId(id!)).toContainText(/123,00\s*zł/);
    await page.getByRole('button', { name: '‹ Raporty', exact: true }).click();
  }
});

for (const width of [320, 390]) {
  test.describe('V10 · Russian reports at ' + width, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'ru-RU' });
    test('seven reports share one period, including stock differences and all five exports', async ({
      page,
    }) => {
      const r = DICTIONARIES.ru.reports;
      await installAuditSession(page, 'owner');
      await page.clock.setFixedTime(new Date('2026-12-24T12:00:00Z'));
      let reads = 0;
      await page.route('**' + auditBase + '/reports?*', (route) => {
        const base = emptyReport(new URL(route.request().url()));
        if (base.from === '2026-12-01') reads++;
        const payouts = [158000, 140000, 136000, 120000].map((revenueGrosze, i) => ({
          staffId: String(i),
          name: 'Мастер ' + (i + 1),
          revenueGrosze,
          servicesCount: 10,
          commissionPercent: 50,
          commissionGrosze: revenueGrosze / 2,
          productCommissionPercent: 0,
          tipsGrosze: 100,
          payoutGrosze: revenueGrosze / 2 + 100,
        }));
        return route.fulfill({
          json: {
            ...base,
            totals: {
              ...base.totals,
              visits: 40,
              paid: 40,
              completed: 40,
              revenueGrosze: 554000,
              clients: 20,
            },
            series: Array.from({ length: 24 }, (_, i) => ({
              key: '2026-12-' + String(i + 1).padStart(2, '0'),
              revenueGrosze: i === 2 || i === 3 ? 265000 : i === 7 ? 24000 : 0,
            })),
            payouts,
            ownerEarningsGrosze: 306839,
            staff: payouts.map((p) => ({
              id: p.staffId,
              displayName: p.name,
              revenueGrosze: p.revenueGrosze,
              completed: p.servicesCount,
              noShow: 0,
              cancelledByClient: 0,
              cancelledBySalon: 0,
            })),
            servicesRanking: {
              best: [{ id: 'one', name: 'Стрижка', completed: 40, revenueGrosze: 554000 }],
              worst: [],
              unsold: [],
            },
            products: {
              ...base.products,
              quantity: 1,
              totalGrosze: 29839,
              items: [{ name: 'Маска', quantity: 1, totalGrosze: 29839, marginGrosze: null }],
            },
            stocktakes: {
              missingQuantity: 0,
              missingGrosze: 0,
              extraQuantity: 42,
              extraGrosze: 42000,
              items: Array.from({ length: 7 }, (_, i) => ({
                name: 'Шампунь ' + (i + 1),
                extra: 6,
                extraGrosze: 6000,
                missing: 0,
                missingGrosze: 0,
              })),
            },
            deliveries: {
              quantity: 253,
              costGrosze: null,
              suppliers: [],
              items: [{ name: 'Бальзам', quantity: 253, costGrosze: null }],
            },
            topClients: [{ id: 'a', name: 'Клиент А', revenueGrosze: 10000, completed: 1 }],
            payments: [{ method: 'cash', revenueGrosze: 554000, paid: 40 }],
          },
        });
      });
      await page.goto(preview());
      await page.getByRole('tab', { name: DICTIONARIES.ru.navigation.more, exact: true }).click();
      await page.getByRole('button', { name: r.open, exact: true }).click();
      if (width === 320)
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const links = page.getByTestId(/^report-open-/);
      await expect(links).toHaveCount(7);
      await expect(page.getByTestId('report-summary')).toContainText('Выручка от услуг');
      await expect(page.getByRole('img', { name: /1 дек ·/ }).first()).toBeVisible();
      await expect(page.getByTestId('report-open-team')).toContainText('4 мастера');
      await expect(page.getByTestId('report-open-payments')).toContainText('40 оплаченных визитов');
      await expect(page.getByTestId('report-open-stock')).toContainText('излишек 42 шт.');
      await expect(page.locator('body')).not.toContainText('2026-12-01');
      for (const [index, title] of [
        'Услуги',
        'Команда',
        'Товары',
        'Склад',
        'Клиенты',
        'Оплаты и касса',
        'Файлы для бухгалтера',
      ].entries()) {
        const link = links.nth(index);
        await expect(link).toHaveAccessibleName(new RegExp('^' + title));
        await link.click();
        await expect(
          page.getByRole('heading', { name: title, level: 1, exact: true }),
        ).toBeVisible();
        await expect(page.getByText('1–24 декабря', { exact: true })).toBeVisible();
        await expect(links).toHaveCount(0);
        await expect(button('i')).toHaveCount(0);
        if (index === 0) {
          await expect(page.getByText('Стрижка', { exact: false })).toBeVisible();
          await expect(page.getByText(r.worst)).toHaveCount(0);
          await expect(page.getByText(r.unsold)).toHaveCount(0);
        }
        if (index === 1) {
          const first = page.getByTestId('report-payout-0');
          await expect(first).not.toContainText('К выплате');
          await first.getByRole('button').click();
          await expect(first).toContainText(/Комиссия: 50%.*К выплате:.*Чаевые:/);
        }
        if (index === 2) await expect(page.getByTestId('report-products')).toContainText('Маска');
        if (index === 3) {
          const items = page.getByText(/^Шампунь /);
          await expect(items).toHaveCount(5);
          await button('Показать все').click();
          await expect(items).toHaveCount(7);
          const supplies = page.getByTestId('report-deliveries');
          await expect(supplies).not.toContainText('Бальзам');
          await supplies.getByRole('button').click();
          await expect(supplies).toContainText('Бальзам');
        }
        if (index === 4)
          await expect(page.getByTestId('report-top-clients')).toContainText('Клиент А');
        if (index === 5)
          await expect(page.getByTestId('report-payments')).toContainText(r.payments);
        for (const label of [r.csv, r.productsCsv, r.stockHistoryCsv, r.tillCsv, r.payoutCsv])
          await expect(button(label)).toHaveCount(index === 6 ? 1 : 0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        await button('‹ ' + r.title).click();
        await expect(button(r.month)).toHaveAttribute('aria-pressed', 'true');
      }
      expect(reads).toBe(1);
    });
  });
}
