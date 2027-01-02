import { expect, test, type Locator } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { pickupDesk } from '../../mobile-business/src/pickupWords';
import { formWords } from '../../mobile-business/src/screens/productFormWords';
import { auditLocales, enlargeText } from './app-audit-client-fixture';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { ordersHeading } from './shop-screens';

const url = useAuditPreview();
const endpoint = '**' + auditBase + '/shop/orders';
async function twice(button: Locator) {
  await button.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
}

for (const locale of auditLocales) {
  for (const width of [320, 390]) {
    test.describe(locale + ' pickup ' + width + 'px', () => {
      test.use({ viewport: { width, height: 844 }, isMobile: true, locale });
      test('130% text, camera retry, ticket lookup and lost responses', async ({ page }) => {
        const t = DICTIONARIES[locale];
        const o = t.businessMenu.orders;
        const w = pickupDesk[locale];
        const form = formWords[locale];
        await installAuditSession(page, 'owner');
        await page.addInitScript(() => {
          Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
            value: async () => {
              sessionStorage.setItem(
                'attempts',
                String(Number(sessionStorage.getItem('attempts')) + 1),
              );
              throw new DOMException('Permission denied', 'NotAllowedError');
            },
          });
        });
        const order = {
          id: 'ab12cd34-0000',
          name: 'Ewa',
          status: 'new',
          pickupAt: '2027-01-12T10:00:00Z',
          pickupTimezone: 'Europe/Warsaw',
          items: [{ name: 'Maska', quantity: 1 }],
          currency: 'PLN',
          totalGrosze: 2500,
        };
        const orders = [
          order,
          { ...order, id: 'aaaa1111', status: 'delivered' },
          { ...order, id: 'bbbb2222', status: 'cancelled' },
        ];
        let offline = false;
        await page.route(endpoint, (r) =>
          offline ? r.abort('failed') : r.fulfill({ json: { orders } }),
        );
        await page.route('**' + auditBase + '/shop/reservations?*', (r) =>
          r.fulfill({ json: { currency: 'PLN', orders: [] } }),
        );
        const writes: string[] = [];
        await page.route(endpoint + '/' + order.id + '/status', (r) => {
          const { status } = r.request().postDataJSON();
          if (status === 'delivered')
            expect(r.request().postDataJSON().pickupPaymentMethod).toBe('card');
          writes.push(status);
          if (writes.length === 1) offline = true;
          else order.status = status;
          return r.abort('failed');
        });
        await page.goto(url());
        await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await button(o.title).click();
        const heading = ordersHeading(page);
        await enlargeText(heading, width);
        const screen = heading.locator('..');
        const field = screen.getByRole('textbox', { name: o.search, exact: true });
        const ready = button(w.ready + ' · #AB12CD34');
        const hand = screen.getByRole('button', { name: /#AB12CD34/ });
        await expect(hand).toBeEnabled();
        await expect(ready).toHaveCount(0);
        await expectAuditTextFits(screen);
        for (const count of [1, 2]) {
          await button(form.scan).click();
          await expect(screen.getByText(form.camera)).toBeVisible();
          await expect
            .poll(() => page.evaluate(() => Number(sessionStorage.getItem('attempts'))))
            .toBe(count);
        }
        for (const [code, message] of [
          ['ffffffff', w.missing],
          ['aaaa1111', o.handed],
          ['bbbb2222', o.cancelled],
          ['ab12cd34extra', w.missing],
        ] as const) {
          await field.fill(code);
          await expect(screen.getByRole('alert')).toHaveText('! ' + message);
          await expect(hand).toHaveCount(0);
        }
        await field.fill('  # aB  12 cD  34  ');
        await expect(field).toHaveValue('AB12CD34');
        await hand.click();
        await expect(page.getByText(`(±15 ${t.touch.minuteUnit})`)).toBeVisible();
        await expect(ready).toBeEnabled();
        await twice(ready);
        const retry = button(t.offline.retry);
        await expect(retry).toBeVisible();
        await expect(ready).toHaveCount(0);
        await expect(hand).toBeDisabled();
        await expect(field).toHaveValue('AB12CD34');
        expect(writes).toEqual(['accepted']);
        offline = false;
        await retry.click();
        await expect(hand).toBeEnabled();
        await expect(screen.getByRole('alert')).toHaveText(t.error.network);
        await hand.click();
        await expect(ready).toBeEnabled();
        await twice(ready);
        await hand.click();
        await expect(page.getByTestId('order-sheet').getByRole('status')).toHaveText(w.ready);
        await expect(screen.getByRole('alert')).toHaveCount(0);
        await expectAuditTextFits(screen);
        await expect(button(o.confirmHand)).toBeDisabled();
        await page.getByRole('radio', { name: t.visit.paymentMethods.card, exact: true }).click();
        await twice(button(o.confirmHand));
        await expect(field).toHaveValue('');
        await expect(screen.getByRole('status')).toHaveText(o.emptyOpen);
        await expect(screen.getByRole('alert')).toHaveCount(0);
        await expect(button(t.day.refresh)).toBeVisible();
        expect(writes).toEqual(['accepted', 'accepted', 'delivered']);
      });
    });
  }
}

test('visit handover retries only the read when verification also fails', async ({ page }) => {
  const t = DICTIONARIES.pl;
  await installAuditSession(page, 'owner');
  const date = '2026-12-03';
  const visit = {
    id: 'visit',
    version: 1,
    date,
    time: '12:00',
    start: date + 'T11:00:00Z',
    end: date + 'T11:30:00Z',
    status: 'completed',
    durationMinutes: 30,
    service: { id: 'svc', name: 'Strzyżenie' },
    staff: { id: 'staff', displayName: 'Anna' },
    customer: { id: 'client', name: 'Ewa' },
    priceGrosze: 5000,
    tipGrosze: 0,
    paidAt: null,
  };
  const path = '**' + auditBase + '/appointments/visit';
  await page.clock.setFixedTime(new Date(date + 'T14:00:00Z'));
  await page.route('**' + auditBase + '/calendar?*', (route) =>
    route.fulfill({
      json: {
        from: date,
        location: { id: 'loc', timezone: 'Europe/Warsaw', currency: 'PLN' },
        staff: [],
        appointments: [visit],
      },
    }),
  );
  await page.route(path, (route) => route.fulfill({ json: visit }));
  const item = {
    id: 'reserved',
    name: 'Maska',
    quantity: 2,
    totalGrosze: 5000,
    status: 'reserved',
  };

  let writes = 0;
  let failVerification = false;
  await page.route(path + '/reservations', (route) => {
    if (failVerification) {
      failVerification = false;
      return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } });
    }
    return route.fulfill({
      json: { reservations: [item], toHandGrosze: item.status === 'reserved' ? 5000 : 0 },
    });
  });
  await page.route(path + '/reservations/reserved/hand-over', (route) => {
    writes++;
    item.status = 'handed';
    failVerification = true;
    return route.abort('connectionreset');
  });
  await page.goto(url());
  await page.getByRole('button', { name: /Ewa.*Strzyżenie/ }).click();
  const section = page.getByTestId('visit-to-hand');
  const give = section.getByRole('button', {
    name: fill(t.products.toHandGiveFor, { name: item.name }),
    exact: true,
  });
  await give.click();
  await twice(page.getByRole('button', { name: t.businessMenu.orders.confirmHand, exact: true }));
  const refresh = section.getByRole('button', {
    name: t.day.refresh + ' · ' + item.name,
    exact: true,
  });
  await expect(refresh).toBeVisible();
  await expect(give).toBeDisabled();
  await twice(refresh);
  await expect(section.getByText(t.products.toHandHanded, { exact: true })).toBeVisible();
  await expect(section.getByRole('alert')).toHaveCount(0);
  expect(writes).toBe(1);
});
