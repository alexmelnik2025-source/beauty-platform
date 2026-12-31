import { randomUUID } from 'node:crypto';
import type { Location, TillClose } from '@beauty/api-client';
import { expect, test } from '@playwright/test';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { seedBusinessLocale } from './business-locale';
import { serveApp } from './mobile-app';

test.use({
  extraHTTPHeaders: freshAddress(),
  viewport: { width: 320, height: 844 },
  isMobile: true,
});

test('J010: cash movements after closing preserve the original count until the owner recounts', async ({
  request,
  page,
}) => {
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const locations = await request.get(salon.base + '/locations', { headers });
  await expect(locations).toBeOK();
  const [location]: Location[] = await locations.json();
  const reports = salon.base + '/locations/' + location!.id + '/reports';
  const date = salon.today;
  async function readTill(): Promise<TillClose> {
    const response = await request.get(reports + '/till-close', { headers, params: { date } });
    await expect(response).toBeOK();
    return response.json();
  }
  expect(await readTill()).toMatchObject({ close: null, movements: [], expectedCashGrosze: 0 });
  const note = 'J010' + 'x'.repeat(196);
  await expect(
    await request.post(reports + '/till-movements', {
      headers: { ...headers, 'idempotency-key': randomUUID() },
      data: { date, kind: 'in', amountGrosze: 100_000_000, note },
    }),
  ).toBeOK();

  const app = await serveApp('mobile-business');
  try {
    await seedBusinessLocale(page);
    await page.addInitScript(
      (token) => localStorage.setItem('beauty.business.refreshToken', token),
      (await salon.login('owner')).refreshToken,
    );
    await page.goto(app.url);
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await page.getByTestId('calendar-summary-action').click();
    await expect(page.getByTestId('day-top')).toHaveAccessibleName(/Przychód · 0(?:,00)?\s*zł ·/);
    const till = page.getByTestId('till');
    const button = (name: string) => till.getByRole('button', { name, exact: true });
    const moves = till.getByTestId('till-moves');
    await button('Więcej').click();
    await expect(moves).toContainText(note);
    await expect(moves).toContainText(/Wpłata 1\s000\s000,00\s*zł/);
    const counted = till.getByLabel('Gotówka w kasie (zł)', { exact: true });
    const diff = till.getByTestId('till-diff');
    await page.getByRole('button', { name: 'Zamknij kasę', exact: true }).click();
    await counted.fill('1 000 000,00');
    await button('Zapisz').click();
    await expect(diff).toHaveText('Zgadza się');
    const original = (await readTill()).close;
    expect(original).toMatchObject({
      countedCashGrosze: 100_000_000,
      expectedCashGrosze: 100_000_000,
      differenceGrosze: 0,
    });

    async function move(kind: string, amount: string, reason: string) {
      await button('Wpłata / wypłata').click();
      const form = till.getByTestId('till-move-form');
      await form.getByRole('radio', { name: kind }).click();
      await form.getByLabel('Kwota (zł)').fill(amount);
      await form.getByLabel('Powód').fill(reason);
      await button('Zapisz').click();
      await expect(moves).toContainText(reason);
    }
    await move('Wypłata z kasy', '0,01', 'Reszta');
    const changed = till.getByText(/Od zamknięcia zmieniły się/);
    await expect(changed).toContainText(/999\s999,99\s*zł/);
    expect(await readTill()).toMatchObject({
      close: original,
      cashOutGrosze: 1,
      expectedCashGrosze: 99_999_999,
    });
    await move('Wpłata do kasy', '0,01', 'Zwrot');
    await expect(changed).toHaveCount(0);
    await moves.getByRole('button', { name: /Usuń: Wpłata .*Zwrot/ }).click();
    await expect(changed).toContainText(/999\s999,99\s*zł/);
    await button('Policz ponownie').click();
    await expect(counted).toHaveValue('1000000');
    await counted.fill('999 999,98');
    await button('Zapisz').click();
    await expect(diff).toHaveText(/Brakuje 0,01\s*zł/);
    await expect(changed).toHaveCount(0);
    const recount = await readTill();
    expect(recount.movements).toHaveLength(2);
    expect(recount.close).toMatchObject({
      countedCashGrosze: 99_999_998,
      expectedCashGrosze: 99_999_999,
      differenceGrosze: -1,
    });

    // Removing the last movement must not hide a count that still needs correcting.
    await moves.getByRole('button', { name: /Usuń: Wypłata .*Reszta/ }).click();
    await expect(moves).not.toContainText('Reszta');
    await moves.getByRole('button', { name: /Usuń: Wpłata .*J010/ }).click();
    await expect(changed).toContainText(/teraz 0,00\s*zł/);
    await button('Policz ponownie').click();
    await counted.fill('0');
    await button('Zapisz').click();
    await expect(diff).toHaveText('Zgadza się');
    expect(await readTill()).toMatchObject({
      movements: [],
      close: { countedCashGrosze: 0, expectedCashGrosze: 0, differenceGrosze: 0 },
    });
  } finally {
    app.server.close();
  }
});
