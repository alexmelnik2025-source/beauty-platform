import { expect, test, type APIResponse } from '@playwright/test';
import { visitWhen } from '../../mobile-business/src/clients';
import { addDays } from '../../mobile-business/src/day';
import { pl } from '../../mobile-business/src/locales/pl';
import { localToInstant } from '../../mobile-business/src/newVisit';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { serveApp } from './mobile-app';
import { openNewClient } from './new-visit';

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

test.use({
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
  viewport: { width: 320, height: 740 },
  isMobile: true,
  locale: 'pl-PL',
});

test('schedule changes, a shared phone and a lost booking response on the Polish form', async ({
  page,
  playwright,
}) => {
  const api = await playwright.request.newContext({
    baseURL: process.env.API_URL ?? 'http://localhost:4000',
    extraHTTPHeaders: freshAddress(),
  });
  const app = await serveApp('mobile-business');
  try {
    const salon = await createRoleSalon(api);
    const { accessToken, refreshToken } = await salon.login('owner');
    const headers = { Authorization: 'Bearer ' + accessToken };
    const [location] = await json<{ id: string }[]>(
      await api.get(salon.base + '/locations', { headers }),
    );
    const base = salon.base + '/locations/' + location!.id;
    const employees = await json<{ id: string; displayName: string; serviceIds: string[] }[]>(
      await api.get(base + '/staff', { headers }),
    );
    const staff = employees.find((s) => s.displayName === 'EJ Staff')!;
    const day = addDays(salon.today, 1);
    const at = (time: string) => localToInstant(day, time, 'Europe/Warsaw');
    await expect(
      await api.put(base + '/staff/' + staff.id + '/working-hours', {
        headers,
        data: {
          days: [
            {
              weekday: new Date(day + 'T12:00:00Z').getUTCDay() || 7,
              intervals: [
                { start: '09:00', end: '13:00' },
                { start: '14:00', end: '17:00' },
              ],
            },
          ],
        },
      }),
    ).toBeOK();
    await page.clock.setFixedTime(new Date(salon.today + 'T12:00:00Z'));
    await page.addInitScript(
      (token) => localStorage.setItem('beauty.business.refreshToken', token),
      refreshToken,
    );
    await page.goto(app.url);
    const n = pl.newVisit;
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
    const save = button(n.save + ' · 80 zł');
    await button(pl.day.actions).click();
    await button(n.title).click();
    await button(/^EJ Cut ·/).click();
    await button(staff.displayName).click();
    await expect(page.getByText(n.noTimes)).toBeVisible(); // day off
    await button(n.nextDay).click();
    await button('09:00').click();
    for (const unavailable of ['08:45', '12:45', '13:00', '16:45', '17:00']) {
      await expect(button(unavailable)).toHaveCount(0);
    }

    // One phone can be typed under a different name. The owner chooses the card explicitly.
    await openNewClient(page, n, 'Jan GB');
    const phone = page.getByLabel(n.phone, { exact: true });
    await phone.fill('500 600 931');
    await save.click();
    await expect(phone).toHaveAccessibleDescription('! ' + pl.clientCard.phoneExists);
    await button('EJ Own Client · +48500600931').click();

    // A competing booking and then a salon-wide block arrive after the form offered the slot.
    await expect(
      await api.post(base + '/appointments', {
        headers,
        data: {
          staffId: staff.id,
          serviceId: staff.serviceIds[0],
          start: at('09:00'),
          customer: { name: 'GB Other', phone: '+48600000231' },
        },
      }),
    ).toBeOK();
    await save.click();
    await expect(page.getByRole('alert')).toContainText(n.problem.taken);
    await expect(button('09:00')).toHaveCount(0);
    await button('14:00').click();
    await expect(
      await api.post(base + '/time-blocks', {
        headers,
        data: { staffId: null, start: at('14:00'), end: at('14:30'), reason: 'GB' },
      }),
    ).toBeOK();
    await save.click();
    await expect(page.getByRole('alert')).toContainText(n.problem.outsideHours);
    await expect(button('14:00')).toHaveCount(0);
    await button('15:00').click();

    // Commit on the real server, then drop only its response. A retry must find that visit.
    let writes = 0;
    await page.route('**' + base + '/appointments', async (route) => {
      writes++;
      expect(route.request().postDataJSON().customerId).toBeTruthy();
      await expect(await route.fetch()).toBeOK();
      await route.abort('connectionreset');
    });
    await save.evaluate((el: HTMLElement) => {
      el.click();
      el.click();
    });
    await expect(page.getByTestId('offline-banner').getByRole('alert')).toContainText(
      pl.offline.title,
    );
    await save.click();
    await button(pl.clients.card + ': EJ Own Client').click();
    await expect(page.getByRole('heading', { name: 'EJ Own Client' })).toBeVisible();
    await expect(
      page.getByText(visitWhen(at('15:00'), 'Europe/Warsaw', 'pl'), { exact: true }),
    ).toBeVisible();
    expect(writes).toBe(1);
    const customers = await json<{ id: string }[]>(
      await api.get(salon.base + '/customers', {
        headers,
        params: { search: '+48500600931' },
      }),
    );
    expect(customers).toHaveLength(1);
    const detail = await json<{ visits: { start: string }[] }>(
      await api.get(salon.base + '/customers/' + customers[0]!.id, { headers }),
    );
    expect(detail.visits.filter((v) => v.start === at('15:00'))).toHaveLength(1);
  } finally {
    app.server.close();
    await api.dispose();
  }
});
