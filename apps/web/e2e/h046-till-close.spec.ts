import { setPaymentOnVisitDay } from './till-fixture';
import { expect, test, type APIResponse, type Page } from '@playwright/test';
import { addDays } from '../../mobile-business/src/day';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

test.use({ extraHTTPHeaders: freshAddress() });

test('H046: a manager corrects a paid visit after the owner closed the till short', async ({
  request,
  page,
  browser,
  baseURL,
}) => {
  const salon = await createRoleSalon(request);
  const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
  const [location] = await json<{ id: string }[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + location!.id;
  const [staff] = await json<{ id: string; serviceIds: string[] }[]>(
    await request.get(base + '/staff', { headers }),
  );
  const date = addDays(salon.today, -1);
  const visit = await request.post(base + '/appointments', {
    headers,
    data: {
      staffId: staff!.id,
      serviceId: staff!.serviceIds[0],
      start: date + 'T10:00:00Z',
      alreadyHappened: true,
      allowOutsideHours: true,
      customer: { name: 'Jan Kowalski', phone: '+48600000046' },
      paid: true,
      paymentMethod: 'cash',
    },
  });
  await expect(visit).toBeOK();
  setPaymentOnVisitDay((await visit.json()).id);

  async function openDay(view: Page, role: 'owner' | 'manager') {
    const { refreshToken } = await salon.login(role);
    await view.context().addCookies([
      {
        name: 'bp_refresh',
        value: refreshToken,
        domain: new URL(baseURL!).hostname,
        path: '/v1/auth',
        httpOnly: true,
        sameSite: 'Strict',
      },
    ]);
    await view.goto('/pl/app/calendar?date=' + date);
  }

  await openDay(page, 'owner');
  const till = page.getByTestId('till');
  await till.getByRole('button', { name: 'Zamknij kasę' }).click();
  const form = till.getByTestId('till-close-form');
  await expect(form).toContainText(/Gotówka za wizyty tego dnia: 80,00\s*zł/);
  await form.getByLabel(/Gotówka w kasie/).fill('70');
  await form.getByRole('button', { name: 'Zapisz' }).click();
  const closed = till.getByTestId('till-closed');
  await expect(closed.getByTestId('till-diff')).toHaveText(/brakuje 10,00\s*zł/);
  await expect(closed).not.toContainText('Od zamknięcia');

  const manager = await browser.newPage({ baseURL });
  try {
    await openDay(manager, 'manager');
    await expect(manager.getByTestId('till-closed')).toContainText('EJ owner');
    await manager.getByRole('button', { name: /Jan Kowalski/ }).click();
    const card = manager.getByRole('dialog');
    await expect(card.getByTestId('paid-chip')).toHaveText('✓ Opłacono · Gotówka');
    await card
      .getByRole('group', { name: 'Sposób płatności' })
      .getByRole('button', { name: 'Karta' })
      .click();
    await expect(card.getByTestId('paid-chip')).toHaveText('✓ Opłacono · Karta');
  } finally {
    await manager.close();
  }

  await page.reload();
  await expect(till).toContainText(/Kasa dnia: 80,00\s*zł/);
  await expect(till).toContainText(/Karta 80,00\s*zł/);
  await expect(closed).toContainText(/Od zamknięcia .*teraz 0,00\s*zł/);
  await expect(closed).toContainText(/policzono 70,00\s*zł \(powinno być 80,00\s*zł\)/);
  await expect(closed.getByTestId('till-diff')).toHaveText(/brakuje 10,00\s*zł/);

  await page.getByRole('link', { name: 'Raporty' }).click();
  await page.getByRole('button', { name: 'Ostatnie 30 dni' }).click();
  const payments = page.getByTestId('report-payments').getByRole('listitem');
  await expect(payments).toHaveCount(1);
  await expect(payments).toContainText(/Karta.*80,00\s*zł/);
  const closes = page.getByTestId('report-till-closes');
  await expect(closes.getByRole('row')).toHaveCount(2);
  await expect(closes.getByRole('row').nth(1)).toContainText(/80,00\s*zł.*70,00\s*zł.*−10,00\s*zł/);
  await expect(closes.getByTestId('report-till-total')).toHaveText(/Różnica razem: −10,00\s*zł/);
});
