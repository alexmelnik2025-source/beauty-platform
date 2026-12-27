import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { statementLabels } from '../../mobile-business/src/screens/myStatementLabels';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
test.use({ locale: 'pl', isMobile: true, viewport: { width: 320, height: 740 } });

test('a seller without visits can distinguish a sale at 0% from an empty month', async ({
  page,
}) => {
  const t = DICTIONARIES.pl;
  const labels = statementLabels.pl;
  await installAuditSession(page, 'staff', { viewOwnEarnings: true });
  await page.clock.setFixedTime(new Date('2026-12-08T12:00:00Z'));
  await page.route('**' + auditBase + '/my-statement?month=2026-11', async (route) => {
    await route.fulfill({
      json: {
        month: '2026-11',
        currency: 'PLN',
        staffName: 'Anna',
        visits: 0,
        revenueGrosze: 0,
        commissionPercent: null,
        commissionGrosze: 0,
        productsGrosze: 2599,
        productCommissionPercent: 0,
        productCommissionGrosze: 0,
        tipsGrosze: 0,
        payoutGrosze: 0,
      },
    });
  });
  await page.goto(preview());
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await button(t.reports.open).click();
  await page.getByTestId('report-open-team').click();
  const card = page.getByRole('heading', { name: labels.title, exact: true }).locator('..');
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await expect(card).toContainText(/25,99\s*zł/);
  await expect(card).toContainText(labels.payout + ' · 0,00');
  await expectAuditTextFits(card);
  await button(labels.title + ', ' + t.day.previousMonth).click();
  await expect(card).toContainText(labels.empty);
  await expect(card).not.toContainText('25,99');
  await button(labels.title + ', ' + t.day.nextMonth).click();
  await expect(card).toContainText(/25,99\s*zł/);
});
