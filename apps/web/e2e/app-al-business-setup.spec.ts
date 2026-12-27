import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-business/src/locales/pl';
import { businessSetupWords } from '../../mobile-business/src/screens/businessSetupWords';
import { alertSettingsWords } from '../../mobile-business/src/screens/staffAlertSettingsWords';
import { enlargeText } from './app-audit-client-fixture';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const words = alertSettingsWords.pl;
for (const width of [320, 390]) {
  test.describe(`${width}px, 130%`, () => {
    test.use({ viewport: { width, height: 740 }, isMobile: true });
    test.beforeEach(async ({ page }) => {
      await installAuditSession(page, 'owner');
    });

    test('first steps open the draft and focus its invalid postal code', async ({ page }) => {
      await page.goto(preview());
      const card = page.getByRole('group', { name: pl.setup.title });
      await enlargeText(card.getByRole('heading'), width);
      const more = card.getByRole('button', { expanded: false });
      await more.click();
      await expect(card.getByRole('button', { expanded: true })).toBeVisible();
      await expectAuditTextFits(card);
      await card
        .getByRole('button', {
          name: pl.setup.go + ': ' + pl.setup.steps.legal + ' — ' + pl.setup.todoLabel,
        })
        .click();
      await page.getByRole('button', { name: pl.navigation.salonDetails, exact: true }).click();
      const zip = page.getByLabel(pl.salon.postalCode, { exact: true });
      await zip.fill('12');
      await page.getByRole('button', { name: pl.salon.save, exact: true }).click();
      await expect(zip).toBeFocused();
      await expect(zip).toHaveAccessibleDescription('! ' + pl.salon.badPostalCode);
      await expectAuditTextFits(page.getByText('! ' + pl.salon.badPostalCode));
      await zip.fill('12-345');
      await expect(zip).toHaveAttribute('aria-invalid', 'false');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });

    test('language, alert field errors and a single retry with retained changes', async ({
      page,
    }) => {
      const settings = {
        version: 1,
        awaitingApproval: true,
        awaitingApprovalHours: 2,
        tillDifferenceGrosze: 1000,
        morningSummary: true,
        unclosedVisits: true,
        lowStock: true,
        shopOrders: true,
        syncFailure: true,
        monthlySummary: true,
        masterStatement: true,
        noShowRebookOffer: false,
      };
      const writes: unknown[] = [];
      let release!: () => void;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route('**/v1/me/notifications?*', (route) => route.fulfill({ json: [] }));
      await page.route('**' + auditBase + '/staff-alert-settings', async (route) => {
        if (route.request().method() === 'GET') return route.fulfill({ json: settings });
        const patch = route.request().postDataJSON();
        writes.push(patch);
        if (writes.length === 1)
          return route.fulfill({
            status: 400,
            json: {
              error: {
                code: 'VALIDATION_ERROR',
                details: [{ path: 'awaitingApprovalHours', message: 'invalid' }],
              },
            },
          });
        if (writes.length === 2) return route.fulfill({ status: 503, json: {} });
        await pending;
        return route.fulfill({ json: { ...settings, ...patch, version: 2 } });
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page.goto(preview());
      await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
      await enlargeText(
        page.getByRole('heading', { name: pl.navigation.more, exact: true }),
        width,
      );
      await button(pl.language + ': Polski').click();
      await expectAuditTextFits(page.getByRole('group', { name: pl.language }));
      await expect(button('PL · Polski')).toHaveAttribute('aria-pressed', 'true');
      await button('PL · Polski').click();
      await button(pl.notifications.open).click();
      await button(words.title).click();
      const toggle = page.getByRole('switch', { name: words.morningSummary });
      await expect(button('10 zł')).toHaveAttribute('aria-pressed', 'true');
      await toggle.click();
      const hours = page.getByRole('group', { name: words.after });
      await hours.getByText('3 godz.', { exact: true }).click();
      await button(words.save).click();
      await expect(hours.getByRole('alert')).toHaveText('! ' + businessSetupWords.pl.invalid);
      await expectAuditTextFits(hours);
      await hours.getByText('4 godz.', { exact: true }).click();
      await expect(hours.getByRole('alert')).toHaveCount(0);
      await button(words.save).click();
      await expect(button(pl.retry)).toBeVisible();
      await expect(toggle).not.toBeChecked();
      await expectAuditTextFits(page.getByRole('list', { name: pl.notifications.title }));
      try {
        await button(pl.retry).dblclick();
        await expect(toggle).toBeDisabled();
        await expect.poll(() => writes.length).toBe(3);
      } finally {
        release();
      }
      await expect(page.getByText(words.saved, { exact: true })).toBeVisible();
      await expect(button(words.save)).toBeDisabled();
      expect(writes).toEqual(
        [3, 4, 4].map((awaitingApprovalHours) => ({
          version: 1,
          morningSummary: false,
          awaitingApprovalHours,
        })),
      );
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });
  });
}
