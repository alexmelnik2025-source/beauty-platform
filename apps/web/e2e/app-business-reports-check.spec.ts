import { expect, test, type Page, type Locator } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { reportMoney } from '../../mobile-business/src/reports';
import { statementLabels } from '../../mobile-business/src/screens/myStatementLabels';
import {
  auditBase,
  installAuditSession,
  useAuditPreview,
  expectAuditTextFits,
} from './audit-business';
import { openReportCalendar, pickReportDays } from './report-period';

const preview = useAuditPreview();
const name = 'Aleksandra Konstantynopolska-Kowalczyk';
const revenue = 987654320;
const payout = revenue / 4;
const ownerIncome = revenue - payout;
const commission = {
  staffId: 'other',
  displayName: name,
  active: true,
  commissionPercent: 25,
  productCommissionPercent: 10,
};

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

async function checkLayout(page: Page) {
  await expect(page.locator('body')).not.toContainText(/undefined|NaN/);
  const buttons = page.getByRole('button');
  const issues = await buttons.evaluateAll((elements) =>
    elements.flatMap((el) => {
      const { width, height } = el.getBoundingClientRect();
      const label = el.getAttribute('aria-label') || el.textContent;
      return !label?.trim() || width < 44 || height < 44 ? [{ label, width, height }] : [];
    }),
  );
  expect(issues).toEqual([]);
  await expectAuditTextFits(page.locator('body'));
}

async function aboveCapsule(page: Page, last: Locator) {
  await last.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await expect(last).toBeInViewport({ ratio: 1 });
  const box = (await last.boundingBox())!;
  const capsule = page.getByRole('tablist').locator('..');
  // Reports currently open full screen. Also guard against a floating bar covering the last line.
  if (await capsule.isVisible()) {
    expect(box.y + box.height).toBeLessThanOrEqual((await capsule.boundingBox())!.y);
  }
  expect(
    await last.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.bottom - 2));
    }),
  ).toBe(true);
}

for (const locale of ['pl', 'ru'] as const)
  for (const width of [320, 390]) {
    test.describe(`Reports ${locale} ${width}px at 130%`, () => {
      test.use({
        viewport: { width, height: 740 },
        isMobile: true,
        locale: locale === 'pl' ? 'pl-PL' : 'ru-RU',
      });
      const t = DICTIONARIES[locale];
      const r = t.reports;
      const labels = statementLabels[locale];
      const money = reportMoney('PLN', locale);
      async function open(page: Page, role: 'staff' | 'owner') {
        await page.clock.setFixedTime(new Date('2026-12-08T12:00:00Z'));
        await page.route('**' + auditBase + '/reports?*', (route) => {
          const base = emptyReport(new URL(route.request().url()));
          const own = role === 'staff';
          const amount =
            base.from === '2026-12-01' && base.to === '2026-12-08'
              ? revenue
              : base.from === '2026-12-08' && base.to === base.from
                ? 12000
                : 0;
          const count = amount ? 1 : 0;
          return route.fulfill({
            json: {
              ...base,
              scope: own ? 'own' : 'location',
              series: [],
              servicesRanking: { best: [], worst: [], unsold: [] },
              totals: {
                ...base.totals,
                visits: count,
                paid: count,
                completed: count,
                revenueGrosze: amount,
                averageTicketGrosze: amount,
              },
              amounts: {
                turnoverGrosze: amount,
                commissionsGrosze: amount / 4,
                tipsDueGrosze: 0,
                payoutGrosze: amount / 4,
              },
              // Include the owner's figure even in the personal response to detect accidental disclosure.
              ownerEarningsGrosze: amount * 0.75,
              payouts: amount
                ? [
                    {
                      staffId: own ? 'staff' : 'other',
                      name: own ? 'Anna' : name,
                      servicesCount: 1,
                      revenueGrosze: amount,
                      commissionPercent: 25,
                      commissionGrosze: amount / 4,
                      tipsGrosze: 0,
                      payoutGrosze: amount / 4,
                    },
                  ]
                : [],
            },
          });
        });
        await page.goto(preview());
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
        await button(r.open).click();
        const heading = page.getByRole('heading', { name: r.title, exact: true });
        const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const before = await size();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        expect(await size()).toBeCloseTo(before * 1.3, 1);
        expect(await page.evaluate(() => innerWidth)).toBe(width);
        const summary = page.getByTestId('report-summary');
        await expect(summary).toContainText(money(revenue));
        await checkLayout(page);
        return { button, summary };
      }

      test('owner changes periods and checks team commissions', async ({ page }) => {
        await installAuditSession(page, 'owner');
        await page.route('**' + auditBase + '/reports/commissions', (route) =>
          route.fulfill({ json: { staff: [commission] } }),
        );
        const { button, summary } = await open(page, 'owner');
        await button(r.today).click();
        await expect(summary).toContainText(money(12000));
        await button(r.month).click();
        await expect(summary).toContainText(money(revenue));
        await page.getByTestId('report-open-team').click();
        await expect(page.getByTestId('report-team-totals')).toContainText(money(ownerIncome));
        const row = page.getByTestId('report-payout-other');
        await expect(row).toContainText(name);
        await expect(row).not.toContainText(money(payout));
        await row.getByRole('button').click();
        await expect(row).toContainText(money(payout));
        await button(r.commissionsSet).click();
        const list = page.getByTestId('commission-list');
        await expect(list.getByLabel(r.commissionServices + ' % — ' + name)).toHaveValue('25');
        await expect(list.getByLabel(r.commissionProducts + ' % — ' + name)).toHaveValue('10');
        await checkLayout(page);
        await aboveCapsule(page, list.getByText(r.commissionsSetHint));
        await button('‹ ' + r.title).click();
        await openReportCalendar(page);
        await pickReportDays(page, '2026-03-05', '2026-03-12');
        await checkLayout(page);
        const [request] = await Promise.all([
          page.waitForRequest('**' + auditBase + '/reports?*'),
          button(r.showReport).click(),
        ]);
        const query = new URL(request.url()).searchParams;
        expect([query.get('from'), query.get('to')]).toEqual(['2026-03-05', '2026-03-12']);
        await expect(button(r.details)).toHaveCount(0);
        await expect(page.getByText(r.empty, { exact: true })).toBeVisible();
        await page.getByTestId('report-open-team').click();
        await expect(row).toHaveCount(0);
        await checkLayout(page);
      });

      test('staff sees only personal earnings and can switch to an empty month', async ({
        page,
      }) => {
        await installAuditSession(page, 'staff', { viewOwnEarnings: true });
        await page.route('**' + auditBase + '/my-statement?*', (route) => {
          const month = new URL(route.request().url()).searchParams.get('month');
          if (month !== '2026-11' && month !== '2026-10') return route.fulfill({ status: 400 });
          const full = month === '2026-11';
          return route.fulfill({
            json: {
              month,
              currency: 'PLN',
              staffName: 'Anna',
              visits: full ? 1 : 0,
              revenueGrosze: full ? revenue : 0,
              commissionPercent: 25,
              commissionGrosze: full ? payout : 0,
              productsGrosze: 0,
              productCommissionPercent: 0,
              productCommissionGrosze: 0,
              tipsGrosze: 0,
              payoutGrosze: full ? payout : 0,
            },
          });
        });
        const { button, summary } = await open(page, 'staff');
        await expect(summary).not.toContainText(r.ownPayout);
        await page.getByTestId('report-open-team').click();
        await expect(page.getByTestId('report-team-totals')).toContainText(r.ownPayout);
        await expect(page.getByTestId('report-payout-staff')).toContainText('Anna');
        await expect(page.getByText(r.teamPayout, { exact: true })).toHaveCount(0);
        await expect(page.getByTestId('report-team-totals')).not.toContainText(r.ownerEarnings);
        await expect(page.locator('body')).not.toContainText(money(ownerIncome));
        await expect(page.getByText(name)).toHaveCount(0);
        await expect(page.getByTestId('report-commissions')).toHaveCount(0);
        const card = page.getByRole('heading', { name: labels.title, exact: true }).locator('..');
        await expect(card).toContainText(labels.payout + ' · ' + money(payout));
        await checkLayout(page);
        await aboveCapsule(page, card);
        await button(labels.title + ', ' + t.day.previousMonth).click();
        await expect(card).toContainText(labels.empty);
        await expect(card).not.toContainText(money(payout));
        await checkLayout(page);
        await button(labels.title + ', ' + t.day.nextMonth).click();
        await expect(card).toContainText(money(payout));
      });
    });
  }
