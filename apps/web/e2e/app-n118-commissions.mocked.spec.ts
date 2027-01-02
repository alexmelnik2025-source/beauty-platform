import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { rateStepWords } from '../../mobile-business/src/screens/rateStepWords';
import { reportLabels } from '../../mobile-business/src/screens/reportLabels';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { analysis, teamReport } from './my-analysis-fixture';

const preview = useAuditPreview();
const reports = '**' + auditBase + '/reports';
const plan = {
  wholeMonth: false,
  steps: [
    { fromGrosze: 0, percent: 40 },
    { fromGrosze: 60_000, percent: 50 },
    { fromGrosze: 120_000, percent: 55 },
  ],
};

async function mockMonth(page: Page, productCommissionPercent: number) {
  // 600 × 40% + 300 × 50% for services, 80 × 12.5% for products, plus tips.
  const current = {
    ...analysis.current,
    servicesGrosze: 39_000,
    productsGrosze: 1000,
    tipsGrosze: 725,
    totalGrosze: 40_725,
  };
  await page.route(reports + '?*', (r) => {
    const report = teamReport(new URL(r.request().url()));
    if (report.from !== current.from || report.to !== current.to)
      return r.fulfill({ json: report });
    const commission = {
      commissionPercent: null,
      commissionGrosze: current.servicesGrosze,
    };
    return r.fulfill({
      json: {
        ...report,
        staff: [{ ...report.staff[0], ...commission }],
        payouts: [
          {
            ...report.payouts[0],
            ...commission,
            productsGrosze: 8000,
            productCommissionPercent,
            productCommissionGrosze: current.productsGrosze,
            tipsGrosze: current.tipsGrosze,
            payoutGrosze: current.totalGrosze,
          },
        ],
        products: { ...report.products, totalGrosze: 8000, quantity: 1 },
        tips: { ...report.tips, totalGrosze: current.tipsGrosze },
      },
    });
  });
  await page.route('**' + auditBase + '/my-analysis?*', (r) => {
    expect(new URL(r.request().url()).searchParams.get('staffId')).toBe('staff');
    return r.fulfill({ json: { ...analysis, own: false, current } });
  });
}

async function checkOwnerPayout(page: Page, lang: 'pl' | 'de') {
  const t = DICTIONARIES[lang];
  const w = rateStepWords[lang];
  await page.clock.setFixedTime(new Date(analysis.today + 'T12:00:00Z'));
  await installAuditSession(page, 'owner');
  for (const name of ['members', 'invitations'])
    await page.route('**/v1/organizations/org/' + name, (r) => r.fulfill({ json: [] }));
  const person = {
    staffId: 'staff',
    displayName: 'Anna',
    active: true,
    commissionPercent: 40,
    productCommissionPercent: 5,
    monthServicesGrosze: 90_000,
  };
  const writes: unknown[] = [];
  await page.route(reports + '/rate-steps', (r) => r.fulfill({ json: { staff: [person] } }));
  await page.route(reports + '/commissions/staff', (r) => {
    const change = r.request().postDataJSON();
    writes.push([r.request().method(), change]);
    Object.assign(person, change);
    return r.fulfill({ json: { staff: [person] } });
  });

  await page.goto(preview());
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  const more = page.getByRole('tab', { name: t.navigation.more, exact: true });
  await more.click();
  await button(t.businessMenu.teamAndHours).click();
  await button('Anna').click();
  await button(t.team.products + ' 5%').click();
  await field(t.team.products + ' %').fill('12,5');
  await button(t.reports.commissionSave).click();
  await expect(button(t.team.products + ' 12,5%')).toBeVisible();
  await button(t.team.services + ' 40%').click();
  await button(w.stepped).click();
  await field(w.from + ' zł 2').fill('600');
  await field(t.team.services + ' % 2').fill('50');
  await button(w.add).click();
  await field(w.from + ' zł 3').fill('1200');
  await field(t.team.services + ' % 3').fill('55');
  await button(w.method + ' ' + w.wholeShort).click();
  await page.getByRole('radio', { name: w.excess }).click();
  await button(t.reports.commissionSave).click();
  await expect(page.getByRole('progressbar', { name: w.revenue })).toHaveAttribute(
    'aria-valuenow',
    '75',
  );
  await expectAuditTextFits(
    page.getByText(fill(w.next, { amount: '300 zł', percent: '55%' }), { exact: true }),
  );
  expect(writes).toEqual([
    ['PUT', { productCommissionPercent: 12.5 }],
    ['PATCH', { ratePlan: plan }],
  ]);

  await mockMonth(page, person.productCommissionPercent);
  await page.reload();
  await more.click();
  await button(t.reports.open).click();
  await page.getByTestId('report-open-team').click();
  await button(t.analysis.ofPerson + ': Anna').click();
  await expect(page.getByRole('heading', { name: 'Anna', exact: true })).toBeVisible();
  for (const [label, amount] of [
    [t.analysis.services, '390'],
    [t.analysis.products, '10'],
    [t.analysis.tips, '7,25'],
  ]) {
    await expectAuditTextFits(
      page.getByRole('group', { name: label + ' · ' + amount + ' zł', exact: true }),
    );
  }
  await expect(page.getByLabel('407,25 zł', { exact: true })).toBeVisible();
  await expect(page.getByRole('group', { name: / · 407,25\s*zł$/ })).toBeVisible();
  await button('‹ ' + reportLabels[lang].team).click();
  const row = page.getByTestId('report-payout-staff');
  await row.getByRole('button', { name: /^Anna ·/ }).click();
  await expect(row).toContainText(
    fill(t.reports.payoutDetail, {
      count: '9',
      revenue: '900,00 zł',
      percent: '390,00 zł',
      payout: '407,25 zł',
      tips: '7,25 zł',
    }),
  );
  await expect(row).toContainText(
    fill(t.reports.payoutRowProducts, {
      products: '80,00 zł',
      commission: '12,5% = 10,00 zł',
    }),
  );
  await expectAuditTextFits(row);
}

for (const lang of ['pl', 'de'] as const) {
  for (const width of [320, 390]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test.describe(`N118 ${lang} ${width} ${colorScheme}`, () => {
        test.use({
          locale: lang === 'pl' ? 'pl-PL' : 'de-DE',
          viewport: { width, height: 800 },
          isMobile: true,
          colorScheme,
        });
        test('owner sets commission steps and reconciles monthly earnings with the payout', async ({
          page,
        }) => {
          await checkOwnerPayout(page, lang);
        });
      });
    }
  }
}
