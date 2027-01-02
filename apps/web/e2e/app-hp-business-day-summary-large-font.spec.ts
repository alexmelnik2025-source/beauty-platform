import { expect, test } from '@playwright/test';
import { reportMoney } from '../../mobile-business/src/reports';
import { DICTIONARIES, LOCALES } from '../../mobile-business/src/i18n';
import { calendarHeaderWords } from '../../mobile-business/src/screens/calendarHeaderWords';
import { statementLabels } from '../../mobile-business/src/screens/myStatementLabels';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
for (const locale of LOCALES) {
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 320, height: 740 }, isMobile: true, hasTouch: true });
    test('day summary and monthly statement at 200%', async ({ page }) => {
      const t = DICTIONARIES[locale];
      const labels = statementLabels[locale];
      await page.clock.setFixedTime(new Date('2026-10-08T12:00:00Z'));
      await installAuditSession(page, 'staff', { viewOwnEarnings: true });
      await page.route('**' + auditBase + '/my-statement?month=2026-09', (route) =>
        route.fulfill({
          json: {
            month: '2026-09',
            staffName: 'Anna',
            currency: 'PLN',
            visits: 120,
            revenueGrosze: 1234567890122,
            commissionPercent: 50,
            commissionGrosze: 617283945061,
            productsGrosze: 10000,
            productCommissionPercent: 25,
            productCommissionGrosze: 2500,
            tipsGrosze: 0,
            payoutGrosze: 617283947561,
          },
        }),
      );
      await page.route('**' + auditBase + '/reports/day-summary?*', (route) =>
        route.fulfill({
          json: {
            date: '2026-10-08',
            scope: 'own',
            staff: [],
            payments: [],
            totalGrosze: 0,
            ownerShareGrosze: null,
          },
        }),
      );
      await page.goto(preview());
      await page.getByTestId('calendar-summary-action').tap();
      await expect(page.getByTestId('day-money')).toBeVisible();
      const heading = page.getByRole('heading', {
        name: calendarHeaderWords[locale].title + ', ',
      });
      const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const normal = await size();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      expect(await size()).toBeCloseTo(normal * 2, 1);
      await expectAuditTextFits(heading.locator('..'));
      const back = page.getByTestId('day-summary-back');
      await expectAuditTextFits(back);
      await back.tap();
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).tap();
      await page.getByRole('button', { name: t.reports.open, exact: true }).tap();
      await page.getByTestId('report-open-team').tap();
      const card = page.getByRole('heading', { name: labels.title, exact: true }).locator('..');
      await expect(card).toContainText(
        labels.payout + ' · ' + reportMoney('PLN', locale)(617283947561),
      );
      await expect(card).toContainText(/25[\s\u00a0\u202f]?%/);
      const splitGroups = await card.evaluate((element) => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (const match of (node.textContent ?? '').matchAll(/\d{3}(?:[.,]\d{2}\b)?/g)) {
            range.setStart(node, match.index);
            range.setEnd(node, match.index + match[0].length);
            if (range.getClientRects().length > 1) return match[0];
          }
        }
        return null;
      });
      expect(splitGroups).toBeNull();
      await expectAuditTextFits(card);
      const month = card.getByText(/2026/);
      await expect(month).toHaveText(/2026/);
      expect(
        await month.evaluate((el) => el.clientHeight / parseFloat(getComputedStyle(el).fontSize)),
      ).toBeLessThan(3);
      const change = (name: string) =>
        card.getByRole('button', { name: labels.title + ', ' + name, exact: true }).tap();
      await change(t.day.previousMonth);
      await expect(card.getByRole('status')).toHaveText(labels.empty);
      await expectAuditTextFits(card);
      await change(t.day.nextMonth);
      await expect(card).toContainText(
        labels.payout + ' · ' + reportMoney('PLN', locale)(617283947561),
      );
    });
  });
}
