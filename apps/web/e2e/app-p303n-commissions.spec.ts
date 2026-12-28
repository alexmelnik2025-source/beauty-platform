import { expect, test } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import {
  auditBase,
  installAuditSession,
  useAuditPreview,
  expectAuditTextFits,
} from './audit-business';
import { openBusinessMenu } from './mobile-app';
import { teamReport } from './my-analysis-fixture';

const preview = useAuditPreview();
const t = DICTIONARIES.pl;
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });

for (const both of [false, true]) {
  test(
    'restores the original service rate after a lost response, products edited: ' + both,
    async ({ page }) => {
      await installAuditSession(page, 'owner');
      const reports = '**' + auditBase + '/reports';
      await page.route(reports + '?*', (route) =>
        route.fulfill({ json: teamReport(new URL(route.request().url())) }),
      );
      const person = {
        staffId: 'anna',
        displayName: 'Anna',
        active: true,
        commissionPercent: 25,
        productCommissionPercent: 10,
      };
      await page.route(reports + '/rate-steps', (route) =>
        route.fulfill({ json: { staff: [person] } }),
      );
      const writes: unknown[] = [];
      await page.route(reports + '/commissions/anna', (route) => {
        const change = route.request().postDataJSON();
        writes.push(change);
        Object.assign(person, change);
        if (writes.length === 1)
          return route.fulfill({ status: 502, json: { code: 'BAD_GATEWAY' } });
        return route.fulfill({ json: { staff: [person] } });
      });
      await page.goto(preview());
      await openBusinessMenu(page, t.reports.open);
      await page.getByTestId('report-open-team').click();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      const section = page.getByTestId('report-commissions');
      await section.getByRole('button', { name: t.reports.commissionsSet }).click();
      const input = section.getByLabel(t.reports.commissionServices + ' % — Anna');
      const save = section.getByRole('button', {
        name: fill(t.reports.commissionSaveFor, { name: 'Anna' }),
      });
      await input.fill('32,5');
      if (both) await section.getByLabel(t.reports.commissionProducts + ' % — Anna').fill('15');
      await save.evaluate((button: HTMLElement) => {
        button.click();
        button.click();
      });
      await expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(writes).toHaveLength(1);
      await input.fill('25');
      await expect(save).toBeEnabled({ timeout: 3000 });
      await save.click();
      await expect(section.getByText(t.reports.commissionSaved)).toBeVisible();
      expect(person.commissionPercent).toBe(25);
      expect(writes[1]).toEqual({ commissionPercent: 25 });
      await expectAuditTextFits(section);
    },
  );
}

test('announces an empty team and keeps the commissions toggle reachable', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const reports = '**' + auditBase + '/reports';
  await page.route(reports + '?*', (route) =>
    route.fulfill({ json: teamReport(new URL(route.request().url())) }),
  );
  await page.route(reports + '/rate-steps', (route) => route.fulfill({ json: { staff: [] } }));
  await page.goto(preview());
  await openBusinessMenu(page, t.reports.open);
  await page.getByTestId('report-open-team').click();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  const section = page.getByTestId('report-commissions');
  await section.getByRole('button', { name: t.reports.commissionsSet }).click();
  await expect(section.getByRole('status')).toHaveText(t.schedule.noStaff);
  await expect(section.getByRole('textbox')).toHaveCount(0);
  const close = section.getByRole('button', { name: t.reports.commissionsHide });
  const box = await close.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await expectAuditTextFits(section);
  await close.click();
  await expect(section.getByTestId('commission-list')).toHaveCount(0);
});
