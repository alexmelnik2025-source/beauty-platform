import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES as business } from '../../mobile-business/src/i18n';
import { formatDay } from '../../mobile-client/src/format';
import { DICTIONARIES as client } from '../../mobile-client/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
} from './audit-business';
import { mockBookingAccount } from './booking-account';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';
import { visitCheckout } from './visit-checkout';

async function doubleText(page: Page, sample: Locator) {
  await expect(sample).toBeVisible();
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
}

async function fits(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(control);
}

async function activate(button: Locator) {
  await fits(button);
  await button.focus();
  await expect(button).toBeFocused();
  await button.press('Enter');
}

for (const locale of ['pl', 'de'] as const)
  for (const colorScheme of ['light', 'dark'] as const)
    for (const width of [320, 390]) {
      test.describe(`N124 ${locale} ${colorScheme} ${width}px 200%`, () => {
        test.use({
          locale: locale === 'de' ? 'de-DE' : 'pl-PL',
          colorScheme,
          viewport: { width, height: 800 },
          isMobile: true,
        });
        test('client booking', async ({ page }) => {
          const app = await serveApp('mobile-client');
          try {
            const { path, slot, service, staff } = await mockBookingSteps(page, '11:00', {
              note: false,
              mood: false,
              drinks: [],
            });
            await mockBookingAccount(page, locale);
            const writes: unknown[] = [];
            await page.route('**/v1/client/holds/nz/confirm', (r) => {
              writes.push(r.request().postDataJSON());
              return r.fulfill({
                json: {
                  manageToken: 'nz',
                  appointment: { id: 'visit', status: 'confirmed', ...slot, service, staff },
                },
              });
            });
            await page.goto(app.url + path.replace('/pl/', `/${locale}/`));
            const b = client[locale].book;
            const heading = (name: string) => page.getByRole('heading', { name, exact: true });
            const button = (name: string) => page.getByRole('button', { name, exact: true });
            await doubleText(page, heading(b.chooseMaster));
            await fits(heading(b.chooseMaster));
            const specialist = page.getByRole('button', { name: /^Ola,.*80/ });
            await activate(specialist);
            await fits(heading(b.pickTime));
            const date = formatDay(slot.date, locale);
            const day = button(date);
            await expect(day).toHaveAttribute('aria-pressed', 'true');
            await fits(day);
            const live = page.getByTestId('booking-selection');
            await expect(live).toHaveAttribute('aria-live', 'polite');
            await expect(live).toHaveText(date);
            await activate(button(slot.time));
            await expect(live).toHaveText(slot.time + ' · ' + date);
            await fits(live);
            await fits(heading(b.yourVisit));
            for (const [name, value] of [
              [b.name, 'Anna Nowak'],
              [b.phone, '600100200'],
            ] as const) {
              const field = page.getByRole('textbox', { name, exact: true });
              await fits(field);
              await field.fill(value);
            }
            await activate(button(b.next));
            await fits(heading(b.summary));
            await expect(page.getByTestId('booking-step-footer')).toContainText(/80/);
            await fits(page.getByText(/^Strzyżenie · Ola ·/));
            await activate(button(b.reserve));
            await fits(heading(b.doneTitle));
            expect(writes).toEqual([
              expect.objectContaining({ name: 'Anna Nowak', phone: '+48600100200' }),
            ]);
          } finally {
            app.server.close();
          }
        });

        test('visit checkout', async ({ page }) => {
          const app = await serveApp('mobile-business');
          try {
            await installAuditSession(page, 'owner');
            const date = '2027-01-12';
            await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
            const visit = {
              id: 'visit',
              version: 2,
              date,
              time: '11:00',
              start: date + 'T10:00:00Z',
              end: date + 'T10:30:00Z',
              durationMinutes: 30,
              service: { id: 'cut', name: 'Combo', priceGrosze: 8000, durationMinutes: 30 },
              priceGrosze: 8000,
              discountGrosze: 0,
              staff: { id: 'staff', displayName: 'Ola' },
              customer: { id: 'anna', name: 'Anna' },
              status: 'completed',
              paidAt: null,
              tipGrosze: 0,
            };
            const base = '**' + auditBase;
            const path = base + '/appointments/visit';
            const reply = (url: string, json: unknown) =>
              page.route(url, (r) => r.fulfill({ json }));
            await reply(base + '/calendar?*', {
              from: date,
              location: { timezone: 'Europe/Warsaw', currency: 'PLN' },
              staff: [],
              appointments: [visit],
            });
            await reply(path, visit);
            await reply(path + '/photos', { items: [] });
            await reply(path + '/products', { sales: [], totalGrosze: 0 });
            await reply(base + '/products', { products: [] });
            await reply(path + '/reservations', { reservations: [], toHandGrosze: 0 });
            const writes: unknown[] = [];
            await page.route(path + '/payment', (r) => {
              writes.push(r.request().postDataJSON());
              return r.fulfill({
                json: {
                  ...visit,
                  version: 3,
                  paidAt: date + 'T12:00:00Z',
                  paymentMethod: 'card',
                  checkoutMethod: 'card',
                },
              });
            });
            await openAuditSalon(page, app.url);
            const t = business[locale];
            await doubleText(
              page,
              page
                .getByRole('tab', { name: t.navigation.calendar, exact: true })
                .getByText(t.navigation.calendar),
            );
            await page.getByRole('button', { name: /Anna · Combo/ }).click();
            const checkout = visitCheckout(page, locale);
            await activate(checkout.open);
            await fits(page.getByRole('heading', { name: t.checkout.settle, exact: true }));
            const card = checkout.method('card');
            await expect(card).toHaveAttribute('aria-pressed', 'false');
            await activate(card);
            await expect(card).toHaveAttribute('aria-pressed', 'true');
            await expect(checkout.method('cash')).toHaveAttribute('aria-pressed', 'false');
            await expect(checkout.pay).toHaveAccessibleName(/80[,.]00/);
            await activate(checkout.pay);
            await fits(
              page.getByText(
                '✓ ' + t.visit.paid + ' · ' + t.visit.paymentMethods.card.toLowerCase(),
                { exact: true },
              ),
            );
            expect(writes).toEqual([
              {
                version: 2,
                paid: true,
                checkout: {
                  method: 'card',
                  serviceIds: [],
                  discountGrosze: 0,
                  tipGrosze: 0,
                  totalGrosze: 8000,
                },
              },
            ]);
          } finally {
            app.server.close();
          }
        });
      });
    }
