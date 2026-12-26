import { expect, test } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { visitProductsWords } from '../../mobile-business/src/visitProductsWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { chosenTime, openOtherTime } from './new-visit';

const url = useAuditPreview();
const date = '2026-12-16';
const staff = { id: 'staff', displayName: 'Anna', active: true, serviceIds: ['cut'], sortOrder: 0 };
const service = {
  id: 'cut',
  name: 'Strzyżenie',
  active: true,
  staffIds: ['staff'],
  priceGrosze: 9000,
  durationMinutes: 60,
  sortOrder: 0,
};
const visit = {
  id: 'sy',
  date,
  time: '11:00',
  start: date + 'T10:00:00Z',
  end: date + 'T11:00:00Z',
  staff,
  service,
  customer: { id: 'ola', name: 'Ola Nowak' },
  status: 'completed',
  version: 1,
  durationMinutes: 60,
  priceGrosze: 9000,
  tipGrosze: 0,
  paidAt: null,
};
const product = 'Wosk modelujący';
for (const locale of ['pl', 'ru'] as const)
  for (const width of [320, 390]) {
    const t = DICTIONARIES[locale];
    test.describe(locale + ' ' + width + 'px at 130%', () => {
      test.use({
        locale: locale === 'ru' ? 'ru-RU' : 'pl-PL',
        viewport: { width, height: 800 },
        isMobile: true,
        hasTouch: true,
        reducedMotion: 'reduce',
      });
      test.beforeEach(async ({ page }) => {
        await installAuditSession(page, 'owner', { bookOutsideHours: true });
        await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
        const reply = (path: string, json: unknown) =>
          page.route('**' + auditBase + path, (r) => r.fulfill({ json }));
        await reply('/calendar?*', {
          from: date,
          to: date,
          location: { id: 'loc', timezone: 'Europe/Warsaw', currency: 'PLN', slotStepMinutes: 15 },
          staff: [{ ...staff, days: [{ date, intervals: [{ start: '09:00', end: '18:00' }] }] }],
          appointments: [visit],
          timeOff: [],
          blocks: [],
        });
        await reply('/waitlist?*', { items: [] });
        await reply('/services', [service]);
        await reply('/staff', [staff]);
        await reply('/availability?*', {
          timezone: 'Europe/Warsaw',
          durationMinutes: 60,
          slots: [],
        });
        await reply('/products', { products: [], sold30Days: [] });
        await reply('/shop/integrations/base', { connected: false });
        await page.route('**/customers?*', (r) => r.fulfill({ json: [] }));
        await page.goto(url());
        const title = page.getByTestId('calendar-date').getByText(t.day.today);
        await expect(title).toBeVisible();
        const size = () => title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const normal = await size();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        expect(await size()).toBeCloseTo(normal * 1.3, 1);
        expect(await page.evaluate(() => innerWidth)).toBe(width);
      });
      test('day summary, month, reduced swipe and shop settings', async ({ page }) => {
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const tab = (name: string) => page.getByRole('tab', { name, exact: true });
        await page.getByTestId('calendar-summary-action').click();
        const summary = button(t.day.summary);
        await expect(summary).toHaveAttribute('aria-expanded', 'false');
        await expectAuditTextFits(summary);
        await expectAuditTextFits(page.getByRole('group', { name: t.day.visits + ' (1)' }));
        await page.getByTestId('day-summary-back').click();
        const dateButton = page.getByTestId('calendar-date');
        await expect(page.getByTestId('day-' + date)).toHaveAttribute('aria-pressed', 'true');
        await dateButton.click();
        const sheet = page.getByTestId('calendar-sheet');
        await expectAuditTextFits(sheet.getByRole('heading'));
        await expect(sheet.getByTestId('pick-' + date)).toHaveAttribute('aria-pressed', 'true');
        await sheet.getByRole('button', { name: t.day.nextMonth }).click();
        await expectAuditTextFits(sheet.getByRole('heading'));
        await sheet.getByRole('button', { name: t.visit.close, exact: true }).click();
        await expect(sheet).toHaveCount(0);
        const box = (await dateButton.boundingBox())!;
        const session = await page.context().newCDPSession(page);
        for (const dx of [0, 30, 70, 120, 175]) {
          await session.send('Input.dispatchTouchEvent', {
            type: dx ? 'touchMove' : 'touchStart',
            touchPoints: [{ x: 260 - dx, y: box.y + box.height / 2 }],
          });
        }
        expect((await dateButton.boundingBox())!.x).toBe(box.x);
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await session.detach();
        await expect(tab(t.clients.open)).toHaveAttribute('aria-selected', 'true');
        await expect(page.getByRole('tabpanel')).toHaveAccessibleName(t.clients.open);
        await tab(t.shop.open).click();
        await tab(t.navigation.shopSettingsTab).click();
        await expectAuditTextFits(page.getByRole('heading', { name: t.shop.title, exact: true }));
        await expectAuditTextFits(
          page.getByRole('heading', { name: t.shipping.title, exact: true }),
        );
        await page.getByRole('switch', { name: t.shipping.enable }).click();
        await expectAuditTextFits(button(t.shipping.title));
        await expect(
          page.getByRole('textbox', { name: t.businessMenu.reservationDays }),
        ).toHaveCount(0);
        await expect(page.getByText(t.businessMenu.reservationDays)).toHaveCount(0);
      });
      test('outside-hours choices and focused field above the keyboard', async ({ page }) => {
        const n = t.newVisit;
        const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
        await button(t.day.actions).click();
        await button(n.title).click();
        await button(/^Strzyżenie ·/).click();
        await openOtherTime(page, n);
        const input = page.getByRole('textbox', { name: n.outsideWork });
        for (const [label, time] of [
          [n.beforeWork, '08:00'],
          [n.afterWork, '18:00'],
        ] as const) {
          await expectAuditTextFits(button(label));
          await button(label).click();
          await expect(chosenTime(page, n, time + ' · ' + n.outsideWork)).toBeVisible();
          await button(n.change + ': ' + n.time).click();
          await expect(button(label)).toHaveAttribute('aria-pressed', 'true');
          await expect(input).toHaveValue(time);
        }
        await expect(button(n.beforeWork)).toHaveAttribute('aria-pressed', 'false');
        await input.focus();
        await page.setViewportSize({ width, height: 400 });
        await expect(input).toBeFocused();
        await expect(input).toBeInViewport({ ratio: 1 });
        const save = button(new RegExp('^' + n.save));
        await expect(save).toBeInViewport({ ratio: 1 });
        await expectAuditTextFits(save);
      });
      test('purchase request wraps on the visit', async ({ page }) => {
        const detail = '**' + auditBase + '/appointments/sy';
        const reply = (suffix: string, json: unknown) =>
          page.route(detail + suffix, (r) => r.fulfill({ json }));
        await reply('', visit);
        await reply('/products', { sales: [], totalGrosze: 0 });
        await reply('/shop/integrations/base', { connected: false });
        await reply('/coupons', { tier: null, applied: [], available: [] });
        await reply('/photos', { items: [] });
        await reply('/gift-voucher-payments', { totalGrosze: 0, payments: [] });
        await reply('/reservations', {
          reservations: [
            {
              id: 'r',
              productId: 'wax',
              name: product,
              quantity: 1,
              totalGrosze: 4200,
              status: 'reserved',
            },
          ],
          toHandGrosze: 4200,
        });
        await page
          .getByRole('button', { name: /Ola Nowak.*Strzyżenie/ })
          .first()
          .click();
        const hand = page.getByTestId('visit-to-hand');
        await expectAuditTextFits(
          hand.getByText(visitProductsWords[locale] + ' ' + product, { exact: true }),
        );
        await expectAuditTextFits(hand.getByRole('heading'));
      });
    });
  }
