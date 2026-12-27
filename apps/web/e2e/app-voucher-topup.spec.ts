import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, fill, LOCALES } from '../../mobile-business/src/i18n';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { visitCheckout } from './visit-checkout';

const preview = useAuditPreview();
const date = '2026-12-26';
const base = '**' + auditBase;
/** SHOTS=<folder> saves the screens shown to the owner. */
const shots = process.env.SHOTS;

type Balance = { balanceGrosze: number; status?: string };
type Write = { id: string; body: { checkout: Record<string, unknown> } };

/** Whole amounts have a no-break space before "zł". */
const zl = (amount: string) => amount + '\u00a0zł';

const visit = (id: string, time: string, customer: string, amountGrosze: number) => ({
  id,
  time,
  customer,
  version: 1,
  amountGrosze,
  dueGrosze: amountGrosze,
  bonusGrosze: 0,
  voucherGrosze: 0,
  tipGrosze: 0,
  tipPaidOut: false,
  paid: false,
  marked: false,
  completed: true,
  method: null as string | null,
});

/** The vouchers by code; a change made by a test is what the server says from then on. */
async function mockVouchers(page: Page, vouchers: Record<string, Balance>) {
  const looked: string[] = [];
  await page.route(base + '/appointments/*/gift-voucher-balance/*', (route) => {
    const code = decodeURIComponent(route.request().url().split('/').pop()!);
    looked.push(code);
    const found = vouchers[code];
    return found
      ? route.fulfill({ json: { validUntil: null, status: 'active', ...found } })
      : route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } });
  });
  return looked;
}

async function openDay(
  page: Page,
  locale: (typeof LOCALES)[number],
  vouchers: Record<string, Balance>,
  answer?: (write: Write) => { status: number; code: string } | undefined,
) {
  await page.clock.setFixedTime(new Date(date + 'T14:00:00Z'));
  await installAuditSession(page, 'staff');
  await page.route(base, (r) => r.fulfill({ json: { id: 'loc', controlledAccounting: true } }));
  const visits = [
    visit('emil', '13:20', 'Emil Demo 7', 10_000),
    visit('ola', '14:00', 'Ola Demo 6', 12_000),
  ];
  await page.route(base + '/reports/settlement?*', (r) =>
    r.fulfill({
      json: {
        date,
        scope: 'own',
        controlled: true,
        servicesGrosze: 0,
        productsGrosze: 0,
        staff: [
          {
            id: 'ilian',
            name: 'Ilian',
            snapshot: 'a'.repeat(64),
            settled: false,
            missing: visits.filter((v) => !v.marked).length,
            clients: 2,
            totalGrosze: 22_000,
            cashGrosze: 0,
            cardGrosze: 0,
            tipsOutGrosze: 0,
            visits,
          },
        ],
      },
    }),
  );
  const looked = await mockVouchers(page, vouchers);
  const writes: Write[] = [];
  await page.route(base + '/appointments/*/payment', (route) => {
    const id = route.request().url().split('/').at(-2)!;
    const write = { id, body: route.request().postDataJSON() };
    writes.push(write);
    const refused = answer?.(write);
    if (refused)
      return route.fulfill({
        status: refused.status,
        json: { error: { code: refused.code } },
      });
    const paid = visits.find((v) => v.id === id)!;
    const { checkout } = write.body;
    Object.assign(paid, {
      version: 2,
      paid: true,
      marked: true,
      method: checkout.restMethod ?? checkout.method,
      voucherGrosze: checkout.voucherGrosze,
      dueGrosze: paid.amountGrosze - Number(checkout.voucherGrosze),
    });
    return route.fulfill({ json: { id } });
  });
  const t = DICTIONARIES[locale];
  const title = t.accounting.myDay + ' · 26.12';
  await page.goto(preview());
  await page.getByTestId('calendar-summary-action').click();
  await page.getByRole('button', { name: title, exact: true }).click();
  const heading = page.getByRole('heading', { name: title });
  await expect(heading).toBeVisible();
  return {
    t,
    heading,
    looked,
    writes,
    byVoucher: page.getByRole('button', { name: t.checkout.voucher, exact: true }),
    code: page.getByLabel(t.checkout.code, { exact: true }),
    box: page.getByTestId('voucher-balance'),
    pay: page.getByRole('button', { name: new RegExp('^' + t.checkout.settle + ' · ') }),
    rest: (amount: string, way: 'cash' | 'card' | 'blik') =>
      page.getByRole('button', {
        name: fill(t.checkout.topUp, { amount: zl(amount) }) + ': ' + t.checkout.restBy[way],
        exact: true,
      }),
  };
}

test.describe('in Russian, as on the approved picture', () => {
  test.use({
    viewport: { width: 390, height: 1100 },
    deviceScaleFactor: 2,
    isMobile: true,
    locale: 'ru-RU',
  });

  test('«My day» shows the balance and takes the difference', async ({ page }) => {
    const day = await openDay(page, 'ru', {
      JQXVKCDZ: { balanceGrosze: 30_000 },
      RK4KA6XH: { balanceGrosze: 8_000 },
    });
    await day.byVoucher.first().click();
    await day.code.fill('JQXV KCDZ');
    await expect(day.box).toHaveText(
      `На сертификате ${zl('300')}Спишется ${zl('100')}, останется ${zl('200')}`,
    );
    await day.byVoucher.nth(1).click();
    await day.code.nth(1).fill('RK4K A6XH');
    await expect(day.box.nth(1)).toHaveText(`На сертификате ${zl('80')}Доплатить ${zl('40')}`);
    const pay = day.pay.nth(1);
    await expect(pay).toHaveText('Рассчитать · 80 + ' + zl('40'));
    await expect(pay).toBeDisabled();
    await day.rest('40', 'cash').click();
    await expect(day.rest('40', 'cash')).toHaveAttribute('aria-pressed', 'true');
    await expect(pay).toBeEnabled();
    if (shots) await page.screenshot({ path: shots + '/topup-1.png' });

    await pay.evaluate((el: HTMLElement) => {
      el.click();
      el.click();
    });
    await expect(page.getByText('Сертификат', { exact: true })).toHaveCount(3);
    expect(day.writes).toEqual([
      {
        id: 'ola',
        body: {
          version: 1,
          paid: true,
          checkout: {
            method: 'voucher',
            tipGrosze: 0,
            totalGrosze: 12_000,
            voucherCode: 'RK4KA6XH',
            voucherGrosze: 8_000,
            restMethod: 'cash',
          },
        },
      },
    ]);
    if (shots) await page.screenshot({ path: shots + '/topup-2.png' });
  });

  test('the checkout of a visit does the same', async ({ page }) => {
    await page.clock.setFixedTime(new Date(date + 'T14:00:00Z'));
    await installAuditSession(page, 'owner');
    let current: Record<string, unknown> = {
      id: 'visit',
      version: 1,
      date,
      time: '14:00',
      start: date + 'T13:00:00Z',
      end: date + 'T13:30:00Z',
      status: 'completed',
      source: 'manual',
      service: { id: 'cut', name: 'Strzyżenie krótkie' },
      staff: { id: 'staff', displayName: 'Ilian' },
      customer: { id: 'ola', name: 'Ola Demo 6', phone: null, email: null },
      durationMinutes: 30,
      priceGrosze: 12_000,
      discountGrosze: 0,
      paidAt: null,
      tipGrosze: 0,
      history: [],
    };
    const path = base + '/appointments/visit';
    const vouchers = { RK4KA6XH: { balanceGrosze: 8_000 } };
    await mockVouchers(page, vouchers);
    await page.route(base + '/calendar?*', (r) =>
      r.fulfill({
        json: {
          from: date,
          location: { id: 'loc', timezone: 'Europe/Warsaw', currency: 'PLN' },
          staff: [],
          appointments: [current],
        },
      }),
    );
    await page.route(path, (r) => r.fulfill({ json: current }));
    await page.route(path + '/products', (r) =>
      r.fulfill({ json: { sales: [], totalGrosze: 0, reservations: [] } }),
    );
    await page.route(path + '/gift-voucher-payments', (r) =>
      r.fulfill({ json: { payments: [], totalGrosze: 0 } }),
    );
    const writes: Write['body'][] = [];
    await page.route(path + '/payment', (r) => {
      writes.push(r.request().postDataJSON());
      if (writes.length === 1) {
        vouchers.RK4KA6XH.balanceGrosze = 5_000;
        return r.fulfill({ status: 409, json: { error: { code: 'VOUCHER_BALANCE_CHANGED' } } });
      }
      current = {
        ...current,
        version: 2,
        paidAt: date + 'T14:00:00Z',
        paymentMethod: 'card',
        checkoutMethod: 'card',
      };
      return r.fulfill({ json: current });
    });
    await page.goto(preview());
    await page.getByText('Ola Demo 6').first().click();
    const checkout = visitCheckout(page, 'ru');
    await checkout.open.click();
    await checkout.method('voucher').click();
    const w = DICTIONARIES.ru.checkout;
    const code = page.getByLabel(w.code, { exact: true });
    await code.fill('RK4K A6XH');
    const box = page.getByTestId('voucher-balance');
    await expect(box).toHaveText(`На сертификате ${zl('80')}Доплатить ${zl('40')}`);
    await page.getByRole('button', { name: /: Картой$/ }).click();
    await expect(checkout.pay).toHaveText(`80 + ${zl('40')} · Рассчитать`);
    if (shots) {
      await code.scrollIntoViewIfNeeded();
      await page.screenshot({ path: shots + '/topup-3.png' });
    }
    await checkout.pay.click();
    // Somebody used the voucher meanwhile: nothing was paid, the new difference is shown.
    await expect(page.getByText('! ' + w.voucherChanged)).toBeVisible();
    await expect(box).toHaveText(`На сертификате ${zl('50')}Доплатить ${zl('70')}`);
    if (shots) await page.screenshot({ path: shots + '/topup-4.png' });
    await checkout.pay.click();
    await expect(checkout.pay).toHaveCount(0);
    expect(writes.map((b) => b.checkout)).toMatchObject([
      { voucherGrosze: 8_000, restMethod: 'card', totalGrosze: 12_000 },
      { voucherGrosze: 5_000, restMethod: 'card', totalGrosze: 12_000 },
    ]);
  });
});

for (const locale of LOCALES) {
  test.describe(`320 px with large text ${locale}`, () => {
    test.use({ locale, viewport: { width: 320, height: 800 }, isMobile: true });

    test('says why a code cannot be used and never shows another code’s balance', async ({
      page,
    }) => {
      const day = await openDay(page, locale, {
        USEDUP22: { balanceGrosze: 0, status: 'used' },
        EXPRED22: { balanceGrosze: 5_000, status: 'expired' },
        CANCEL22: { balanceGrosze: 5_000, status: 'cancelled' },
        GQQDCQDE: { balanceGrosze: 9_950 },
      });
      const { t } = day;
      await enlargeText(day.heading);
      await day.byVoucher.first().click();
      const alert = day.code.locator('..').getByRole('alert');
      await day.code.fill('GQQD-CQD');
      await expect(day.box).toHaveCount(0);
      expect(day.looked).toEqual([]);
      for (const [code, text] of [
        ['ZZZZ9999', t.vouchers.notFound],
        ['USEDUP22', t.checkout.voucherEmpty],
        ['EXPRED22', t.vouchers.errorExpired],
        ['CANCEL22', t.vouchers.errorCancelled],
        ['GQQDCQDEXX', t.vouchers.notFound],
      ] as const) {
        await day.code.fill(code);
        await expect(alert).toHaveText('! ' + text);
        await expectAuditTextFits(alert);
        await expect(day.box).toHaveCount(0);
        await expect(day.pay).toBeDisabled();
      }

      // The answer about the first code comes after the second one was typed.
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route(base + '/appointments/*/gift-voucher-balance/SLQWSLQW', async (route) => {
        await held;
        await route
          .fulfill({ json: { balanceGrosze: 99_900, validUntil: null, status: 'active' } })
          .catch(() => {});
      });
      await day.code.fill('SLQWSLQW');
      await expect(page.getByText(t.loading, { exact: true })).toBeVisible();
      await expect(day.box).toHaveCount(0);
      await day.code.fill('gqqd-cqde');
      await expect(day.box).toContainText('99,50');
      release();
      await expect(day.box).not.toContainText('999');
      await expectAuditTextFits(day.box);
      for (const way of ['cash', 'card', 'blik'] as const) {
        const choice = day.rest('0,50', way);
        await expectFits(choice);
        await expectAuditTextFits(choice);
      }
      await day.rest('0,50', 'blik').click();
      await expect(day.pay).toBeEnabled();
      await expectAuditTextFits(day.pay);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    });
  });
}
