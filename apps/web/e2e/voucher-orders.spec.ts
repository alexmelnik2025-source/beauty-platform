import { expect, test } from '@playwright/test';

/** Vouchers ordered in the client app, taken in the cabinet: one payment, and what it says. */
test.use({ viewport: { width: 320, height: 800 } });
const order = {
  id: 'x',
  number: 4821,
  clientName: 'Adam Demo',
  amountGrosze: 20_000,
  gift: true,
  date: '2026-12-27',
  time: '12:40',
  status: 'waiting',
};

for (const role of ['owner', 'staff'] as const)
  test(`${role}: a waiting voucher is paid once, even after a lost answer`, async ({ page }) => {
    let orders = [order];
    const paid: { body: unknown; key: string | undefined }[] = [];
    const responses: Record<string, unknown> = {
      'auth/refresh': { accessToken: 'test' },
      me: { user: { name: 'Anna' }, organizations: [{ id: 'o' }] },
      locations: [
        { id: 'l', name: 'Salon', country: 'PL', currency: 'PLN', timezone: 'Europe/Warsaw' },
      ],
      permissions: { me: { role, access: role, permissions: { sellVouchers: true } } },
      'gift-vouchers': {
        vouchers: [],
        activeBalanceGrosze: 0,
        expiringSoon: { count: 0, until: '2027-01-26' },
      },
    };
    await page.route('**/v1/**', (route) => {
      const key = new URL(route.request().url()).pathname.replace(
        /^\/v1\/(organizations\/o\/(locations\/l\/)?)?/,
        '',
      );
      if (key === 'gift-voucher-orders')
        return route.fulfill({ json: { currency: 'PLN', orders } });
      if (key === 'gift-voucher-orders/x/pay') {
        paid.push({
          body: route.request().postDataJSON(),
          key: route.request().headers()['idempotency-key'],
        });
        if (paid.length === 1) return route.abort('connectionreset');
        orders = [];
        return route.fulfill({ json: { ...order, status: 'paid' } });
      }
      return route.fulfill({ json: responses[key] ?? [] });
    });
    await page.goto('/pl/app/vouchers');
    const section = page.getByRole('region', {
      name: /^Karty podarunkowe czekają na zapłatę · 1$/,
    });
    await expect(section).toContainText('Karta podarunkowa');
    await expect(section).toContainText('№ 4821');
    await section.getByRole('button', { name: /^Przyjmij zapłatę/ }).click();
    const confirm = section.getByRole('button', { name: /^Zapłacono/ });
    await confirm.click();
    await expect(section).toContainText('Wybierz, czym zapłacił klient.');
    expect(paid).toEqual([]);
    await section.getByRole('radio', { name: 'BLIK' }).check();
    await confirm.click();
    await expect(section).toContainText('Brak potwierdzenia.');
    await confirm.click();
    await expect(page.getByRole('status').filter({ hasText: 'Adam Demo' })).toBeVisible();
    expect(paid.map((x) => x.body)).toEqual([{ paymentMethod: 'blik' }, { paymentMethod: 'blik' }]);
    expect(paid[1]!.key).toBe(paid[0]!.key);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  });
