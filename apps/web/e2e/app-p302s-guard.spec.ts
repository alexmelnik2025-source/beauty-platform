import { expect, test } from '@playwright/test';
import { DICTIONARIES, LOCALES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const url = useAuditPreview();
const path = '**' + auditBase + '/cancellation-guard';
test.use({ viewport: { width: 320, height: 740 }, isMobile: true });

for (const locale of LOCALES) {
  test.describe(locale, () => {
    test.use({ locale });
    test('an empty client list stays readable when only the rules fail', async ({ page }) => {
      const t = DICTIONARIES[locale];
      const g = t.guard;
      await installAuditSession(page, 'manager');
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const settings = {
        enabled: false,
        maxChanges: 2,
        windowHours: 48,
        lateCancelMinutes: null,
        maxNoShows: null,
        action: 'approval',
        version: 1,
      };
      let reads = 0,
        lists = 0,
        writes = 0;
      await page.route(path, (route) => {
        if (route.request().method() === 'PUT') {
          writes++;
          return route.fulfill({
            json: { ...settings, ...route.request().postDataJSON(), version: 2 },
          });
        }
        return ++reads === 1
          ? route.fulfill({ status: 503, json: {} })
          : route.fulfill({ json: settings });
      });
      await page.route(path + '/clients', (route) => {
        lists++;
        return route.fulfill({ json: { currency: 'PLN', items: [] } });
      });
      await page.goto(url());
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await button(g.open).click();
      await expect(button(t.day.refresh)).toBeEnabled();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      await expect.soft(page.getByRole('heading', { name: g.clients, exact: true })).toBeVisible();
      await expectAuditTextFits(page.getByText(g.none, { exact: true }));
      await expect(page.getByText(g.offList, { exact: true })).toHaveCount(0);
      await button(t.day.refresh).click();
      await expectAuditTextFits(page.getByText(g.offList, { exact: true }));
      expect(lists).toBe(1);
      await button(g.rulesChange).click();
      const field = page.getByRole('textbox', { name: g.changes, exact: true });
      const save = button(g.rulesSave);
      await expect(save).toHaveCount(0);
      await field.fill('0');
      for (const control of [field, save, page.getByRole('checkbox', { name: g.changesOn })]) {
        const box = await control.boundingBox();
        expect(box?.width).toBeGreaterThanOrEqual(44);
        expect(box?.height).toBeGreaterThanOrEqual(44);
      }
      await save.click();
      await expect(field).toHaveAccessibleDescription('! ' + g.problem.changes);
      expect(writes).toBe(0);
      await field.fill('3');
      await save.evaluate((node) => {
        (node as HTMLElement).click();
        (node as HTMLElement).click();
      });
      await expect(page.getByText(g.rulesSaved, { exact: true })).toBeVisible();
      expect(writes).toBe(1);
    });
  });
}
