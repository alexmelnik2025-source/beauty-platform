import { expect, test, type APIResponse } from '@playwright/test';
import type { Location, Staff } from '@beauty/api-client';
import { addDays } from '../../mobile-business/src/day';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { expectAuditTextFits } from './audit-business';
import { stepCalendarDay } from './calendar-day-navigation';
import { serveApp } from './mobile-app';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

test.use({
  viewport: { width: 320, height: 844 },
  isMobile: true,
  extraHTTPHeaders: freshAddress(),
});

test('J009: owner reviews an empty day and settles one specialist without changing another shift', async ({
  page,
  request,
}) => {
  const salon = await createRoleSalon(request);
  const owner = await salon.login('owner');
  const headers = { Authorization: 'Bearer ' + owner.accessToken };
  const [location] = await json<Location[]>(
    await request.get(salon.base + '/locations', { headers }),
  );
  const base = salon.base + '/locations/' + location!.id;
  await expect(
    await request.patch(base, {
      headers,
      data: { version: location!.version, settlementMode: 'reminder', countCash: true },
    }),
  ).toBeOK();
  const staff = await json<Staff[]>(await request.get(base + '/staff', { headers }));
  const regular = staff.find((s) => s.displayName === 'EJ Staff')!;
  await expect(
    await request.put(base + '/reports/commissions/' + regular.id, {
      headers,
      data: { commissionPercent: 42.5 },
    }),
  ).toBeOK();

  async function create(path: string, data: object) {
    return json<{ id: string }>(await request.post(base + path, { headers, data }));
  }
  const free = await create('/services', {
    name: 'Konsultacja',
    durationMinutes: 15,
    priceGrosze: 0,
  });
  const premium = await create('/services', {
    name: 'Pakiet',
    durationMinutes: 30,
    priceGrosze: 10_000_000,
  });
  const name = 'Aleksandra '.repeat(7).trim();
  const other = await create('/staff', { displayName: name, serviceIds: [free.id, premium.id] });
  const date = addDays(salon.today, -1);
  async function visit(
    staffId: string,
    serviceId: string,
    hour: number,
    customer: { name: string; phone: string },
    paid = false,
  ) {
    await create('/appointments', {
      staffId,
      serviceId,
      start: date + 'T' + String(hour).padStart(2, '0') + ':00:00Z',
      alreadyHappened: true,
      allowOutsideHours: true,
      customer,
      ...(paid && { paid, paymentMethod: 'card' }),
    });
  }
  await visit(regular.id, regular.serviceIds[0]!, 10, { name: 'Jan J009', phone: '+48500600909' });
  await visit(other.id, free.id, 8, { name: 'Gość', phone: '' });
  for (let i = 0; i < 10; i++) {
    await visit(other.id, premium.id, 9 + i, { name: 'Klient ' + i, phone: '' }, true);
  }

  const app = await serveApp('mobile-business');
  try {
    await page.clock.setFixedTime(new Date(salon.today + 'T12:00:00Z'));
    await page.addInitScript(
      (token) => localStorage.setItem('beauty.business.refreshToken', token),
      owner.refreshToken,
    );
    await page.goto(app.url);
    const open = page.getByTestId('calendar-summary-action');
    const top = page.getByTestId('day-top');
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
    await open.click();
    await expect(top).toContainText(/\b0\s*zł/);
    await top.click();
    await expect(page.getByTestId('day-team-screen')).toContainText('Brak wizyt w tym dniu');
    await page.getByTestId('day-team-back').click();
    await page.getByTestId('day-summary-back').click();
    await stepCalendarDay(page, -1);
    await open.click();
    await expect(top).toBeVisible();
    const heading = page.getByTestId('day-summary-screen').getByRole('heading').first();
    const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const normal = await fontSize();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    expect(await fontSize()).toBeCloseTo(normal * 2, 1);
    const first = page.getByTestId('day-staff-' + regular.id);
    const second = page.getByTestId('day-staff-' + other.id);
    await top.click();
    await expect(first).toContainText('✕ nie rozliczył');
    // All the other specialist's visits are paid or free, so the API already finished that shift.
    await expect(second).toContainText('✓ rozliczył');
    await page.getByTestId('day-team-back').click();
    await button('Zamknij kasę').click();
    await button('Rozlicz za EJ Staff ›').click();
    await expect(button(/Zakończ zmianę · zaznacz 1 wizytę/)).toBeDisabled();
    await button('Gotówka').click();
    await button(/^Rozlicz · 80,00/).click();
    await expect(button('Zmiana zakończona')).toBeDisabled();
    await button(/Wróć/).click();
    await button(/Wróć/).click();
    const million = /1[\s\u200b]+000[\s\u200b]+000\s*zł/;
    await expect(top).toContainText(/1[\s\u200b]+000[\s\u200b]+080\s*zł/);
    const money = page.getByTestId('day-money');
    await expect(money).toContainText(/Gotówka\s*80\s*zł/);
    await expect(money).toContainText(/Karta\s*1[\s\u200b]+000[\s\u200b]+000\s*zł/);
    await expectAuditTextFits(top);
    await top.click();
    await expect(first).toContainText('✓ rozliczył');
    await expect(second).toContainText('✓ rozliczył');
    await expect(second).toContainText(name);
    await expect(second).toContainText(million);
    await expectAuditTextFits(second);
    await first.click();
    const person = page.getByTestId('day-person-screen');
    await expect(person).toContainText(/Gotówka\s*80\s*zł/);
    await expect(person).toContainText(/Dla specjalisty, 42,5%\s*−\s*34\s*zł/);
    await expect(person).not.toContainText(million);
    await page.getByTestId('day-person-back').click();
    await second.click();
    await expect(person).toContainText(/Karta\s*1[\s\u200b]+000[\s\u200b]+000\s*zł/);
    await expect(person).toContainText('Konsultacja');
    await expect(person).not.toContainText('Jan J009');
  } finally {
    app.server.close();
  }
});
