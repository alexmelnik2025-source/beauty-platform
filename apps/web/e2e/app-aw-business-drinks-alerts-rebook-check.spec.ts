import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES, LOCALES, fill } from '../../mobile-business/src/i18n';
import { alertSettingsWords } from '../../mobile-business/src/screens/staffAlertSettingsWords';
import { businessSetupWords } from '../../mobile-business/src/screens/businessSetupWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { enlargeText } from './app-audit-client-fixture';

const preview = useAuditPreview();
const path = '**' + auditBase;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function target(control: Locator) {
  await expectAuditTextFits(control);
  const box = await control.boundingBox();
  // The browser reports 43.99997 for 44 at some text sizes.
  expect(Math.round(box!.width * 100)).toBeGreaterThanOrEqual(4400);
  expect(Math.round(box!.height * 100)).toBeGreaterThanOrEqual(4400);
}
for (const locale of LOCALES)
  for (const width of [320, 390]) {
    const t = DICTIONARIES[locale];
    const words = alertSettingsWords[locale];
    test.describe(`AW ${locale} ${width}px 130%`, () => {
      test.use({ locale, isMobile: true, viewport: { width, height: 844 } });
      async function menu(page: Page) {
        await page.goto(preview());
        await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
        await enlargeText(
          page.getByRole('heading', { name: t.navigation.more, exact: true }),
          width,
        );
      }
      test('owner edits an empty menu with the keyboard open', async ({ page }) => {
        await installAuditSession(page, 'owner');
        await menu(page);
        const s = t.salon;
        await button(page, t.navigation.settings).click();
        await button(page, s.questions).click();
        const q = t.settings.questions;
        await page.getByRole('switch', { name: q.drinks, exact: true }).click();
        const add = button(page, s.addDrink);
        await target(add);
        const name = page.getByRole('textbox', { name: s.drinkName, exact: true });
        await expect(name).toHaveCount(0);
        await add.click();
        // Closing an empty new drink leaves nothing behind.
        await target(button(page, t.settings.close));
        await button(page, t.settings.close).click();
        await expect(name).toHaveCount(0);
        await expect(button(page, q.drink + ': ' + q.newDrink)).toHaveCount(0);
        await add.click();
        await name.focus();
        await page.setViewportSize({ width, height: 400 });
        await expect(name).toBeFocused();
        await expect(name).toBeInViewport({ ratio: 1 });
        await name.fill('Matcha');
        await expect(name).toHaveAttribute('aria-invalid', 'false');
        await page.setViewportSize({ width, height: 844 });
        for (const label of [
          q.addPhoto,
          fill(t.services.up, { name: 'Matcha' }),
          fill(t.services.down, { name: 'Matcha' }),
          t.settings.done,
          q.remove,
        ])
          await target(button(page, label));
        await button(page, q.remove).click();
        await expect(name).toHaveCount(0);
        await expect(button(page, q.drink + ': Matcha')).toHaveCount(0);
      });
      test('owner corrects a switch error and retries without losing edits', async ({ page }) => {
        await installAuditSession(page, 'owner');
        const settings = {
          morningSummary: true,
          unclosedVisits: true,
          awaitingApproval: true,
          awaitingApprovalHours: 2,
          lowStock: true,
          shopOrders: true,
          syncFailure: false,
          monthlySummary: true,
          masterStatement: true,
          noShowRebookOffer: false,
          tillDifferenceGrosze: 500,
          version: 1,
        };
        const writes: unknown[] = [];
        await page.route('**/v1/me/notifications?*', (r) => r.fulfill({ json: [] }));
        await page.route(path + '/staff-alert-settings', (r) => {
          if (r.request().method() === 'GET') return r.fulfill({ json: settings });
          writes.push(r.request().postDataJSON());
          if (writes.length === 1)
            return r.fulfill({
              status: 400,
              json: {
                error: {
                  code: 'VALIDATION_ERROR',
                  details: [{ path: 'noShowRebookOffer', message: 'invalid' }],
                },
              },
            });
          if (writes.length === 2) return r.fulfill({ status: 503, json: {} });
          return r.fulfill({ json: { ...settings, version: 2 } });
        });
        await menu(page);
        await button(page, t.notifications.open).click();
        await button(page, words.title).click();
        const toggle = page.getByRole('switch', { name: words.noShowRebookOffer });
        await target(toggle);
        await expect(toggle).toHaveAccessibleDescription(words.noShowRebookOfferHint);
        await expectAuditTextFits(page.getByText(words.noShowRebookOfferHint));
        await toggle.click();
        await button(page, words.save).click();
        await expect(toggle).toHaveAccessibleDescription('! ' + businessSetupWords[locale].invalid);
        await toggle.click();
        await expect(toggle).not.toBeChecked();
        await expect(toggle).toHaveAccessibleDescription(words.noShowRebookOfferHint);
        await button(page, words.save).click();
        await button(page, t.retry).click();
        await expect(page.getByText(words.saved, { exact: true })).toBeVisible();
        expect(writes).toEqual(
          [true, false, false].map((noShowRebookOffer) => ({ version: 1, noShowRebookOffer })),
        );
      });
      test('staff cannot edit alerts and can retry checking their own no-show', async ({
        page,
      }) => {
        await installAuditSession(page, 'staff');
        await page.route('**/v1/me/notifications?*', (r) => r.fulfill({ json: [] }));
        await menu(page);
        await button(page, t.notifications.open).click();
        await expect(page.getByText(t.notifications.empty)).toBeVisible();
        await expect(button(page, words.title)).toHaveCount(0);
        const date = '2026-12-08';
        await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
        const visit = {
          id: 'aw',
          version: 1,
          date,
          time: '12:00',
          start: date + 'T11:00:00Z',
          end: date + 'T11:30:00Z',
          status: 'no_show',
          service: { id: 'cut', name: 'Cut' },
          staff: { id: 'staff', displayName: 'Anna' },
          customer: { id: 'ewa', name: 'Ewa' },
          durationMinutes: 30,
          paidAt: null,
          priceGrosze: 10000,
        };
        await page.route(path + '/calendar?*', (r) =>
          r.fulfill({
            json: {
              from: date,
              location: { id: 'loc', timezone: 'Europe/Warsaw', currency: 'PLN' },
              staff: [{ ...visit.staff, days: [] }],
              appointments: [visit],
            },
          }),
        );
        await page.route(path + '/appointments/aw', (r) => r.fulfill({ json: visit }));
        const methods: string[] = [];
        await page.route(path + '/appointments/aw/rebook-offer', (r) => {
          methods.push(r.request().method());
          if (methods.length === 1) return r.fulfill({ status: 503, json: {} });
          if (r.request().method() === 'GET')
            return r.fulfill({ json: { enabled: true, available: true, sentAt: null } });
          return r.fulfill({ status: 409, json: { error: { code: 'ALREADY_SENT' } } });
        });
        await page.goto(preview());
        await page.getByRole('button', { name: /Ewa.*Cut/ }).click();
        const offer = t.visit.rebookOffer;
        const retry = button(page, t.retry + ' · ' + offer.send);
        await enlargeText(retry.getByText(t.retry, { exact: true }), width);
        await target(retry);
        await retry.click();
        const send = button(page, offer.send);
        await target(send);
        await expectAuditTextFits(page.getByText(offer.hint));
        await send.click();
        await expectAuditTextFits(page.getByText(offer.sent));
        await expect(send).toHaveCount(0);
        expect(methods).toEqual(['GET', 'GET', 'POST']);
      });
    });
  }
