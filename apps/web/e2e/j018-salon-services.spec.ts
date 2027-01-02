import { randomUUID } from 'node:crypto';
import { expect, test, type APIResponse } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { expandBusinessRow, openBusinessMenu, serveApp } from './mobile-app';

async function json<T = unknown>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

test.use({ viewport: { width: 320, height: 844 }, isMobile: true });

test('J018: salon saves service and staff prices and keeps service-specific happy hours', async ({
  page,
  request,
}) => {
  const email = `j018-${randomUUID()}@example.com`;
  const password = randomUUID();
  const address = freshAddress();
  await expect(
    await request.post('/v1/auth/register', {
      headers: address,
      data: { email, password, name: 'Jan Nowak' },
    }),
  ).toBeOK();
  const verification = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(verification.text)?.[1];
  expect(token).toBeTruthy();
  await expect(
    await request.post('/v1/auth/verify-email', {
      headers: address,
      data: { token: decodeURIComponent(token!) },
    }),
  ).toBeOK();
  const login = await json<{ accessToken: string }>(
    await request.post('/v1/auth/login', {
      headers: address,
      data: { email, password, clientType: 'mobile' },
    }),
  );
  const headers = { Authorization: `Bearer ${login.accessToken}` };
  const create = async (path: string, data: object) =>
    json<{ id: string }>(await request.post(path, { headers, data }));
  const org = await create('/v1/organizations', { name: 'Studio J018' });
  const locations = `/v1/organizations/${org.id}/locations`;
  const location = await create(locations, {
    name: 'Studio J018',
    addressLine: 'Rynek 1',
    city: 'Warszawa',
    postalCode: '00-001',
  });
  const base = `${locations}/${location.id}`;
  const read = async (path: string) => json(await request.get(base + path, { headers }));
  const staffName = 'Katarzyna ' + 'W'.repeat(70);
  const staff = await create(base + '/staff', { displayName: staffName });
  await create(base + '/staff', { displayName: 'Jan' });
  const free = 'Konsultacja ' + 'A'.repeat(88);
  await create(base + '/services', { name: free, durationMinutes: 15, priceGrosze: 0 });
  const service = await create(base + '/services', {
    name: 'Strzyżenie',
    durationMinutes: 30,
    priceGrosze: 9000,
    staffIds: [staff.id],
  });
  await expect(
    await request.put(`${base}/services/${service.id}/staff-prices`, {
      headers,
      data: { prices: [{ staffId: staff.id, priceGrosze: 0 }] },
    }),
  ).toBeOK();
  const existing = {
    kind: 'hours',
    weekdays: [1],
    start: '08:00',
    end: '10:00',
    discountPercent: 10,
    serviceIds: [service.id],
    staffIds: [],
  };
  await expect(
    await request.put(base + '/happy-hours', {
      headers,
      data: { rules: [existing] },
    }),
  ).toBeOK();

  const app = await serveApp('mobile-business');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const save = async () => {
    const submit = button('Zapisz');
    await submit.scrollIntoViewIfNeeded();
    await expect(submit).toBeInViewport({ ratio: 0.99 });
    await submit.click();
  };
  try {
    await page.setExtraHTTPHeaders(address);
    await page.goto(app.url);
    await page.getByLabel('E-mail lub telefon').fill(email);
    await button('Wyślij kod').click();
    const mail = await waitForEmail(email, /Kod logowania do aplikacji salonu/);
    await page.getByLabel('Kod', { exact: true }).fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
    await button('Zaloguj się').click();
    await expect(page.getByTestId('calendar-date')).toBeVisible();

    await openBusinessMenu(page, 'Usługi');
    const heading = page.getByRole('heading', { name: 'Usługi', exact: true });
    const font = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const normal = await font();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    expect(await font()).toBeCloseTo(normal * 2, 1);
    await expect(
      page.getByRole('button').filter({ has: page.getByText(free, { exact: true }) }),
    ).toContainText(/0,00\s*zł/);
    await expect(
      page.getByText('Nikt jej nie wykonuje — klienci nie zarezerwują jej online'),
    ).toBeVisible();
    await expandBusinessRow(page, 'Strzyżenie');
    await button('Zmień: Strzyżenie').click();
    const price = page.getByLabel('Cena (zł)', { exact: true });
    const personal = page.getByLabel(`Własna cena — ${staffName} (zł)`);
    await expect(price).toHaveValue('90');
    await expect(personal).toHaveValue('0');
    await price.fill('95,50');
    await personal.fill('100000');
    await save();
    await expect(page.getByText('Zapisano: Strzyżenie.')).toBeVisible();
    expect(await read('/services/' + service.id)).toMatchObject({
      priceGrosze: 9550,
      staffIds: [staff.id],
    });
    expect(await read('/staff-prices')).toMatchObject({
      prices: [{ serviceId: service.id, staffId: staff.id, priceGrosze: 10_000_000 }],
    });

    await button('‹ Wróć').click();
    await openBusinessMenu(page, 'Promocje');
    await expect(page.getByText('Usługi: Strzyżenie')).toBeVisible();
    await button('+ Dodaj promocję').click();
    await button('Godziny / dni').click();
    await button('wt.').click();
    await page.getByLabel('Od (np. 10:00)').fill('10:00');
    await page.getByLabel('Do (np. 13:00)').fill('13:00');
    await page.getByLabel('Rabat, %').fill('20');
    await button('Specjaliści: wszyscy').click();
    await button(staffName).click();
    await save();
    await expect(page.getByText('Zapisano tańsze godziny.')).toBeVisible();
    await expect(page.getByText(`Specjaliści: ${staffName}`)).toBeVisible();
    expect(await read('/happy-hours')).toMatchObject({
      rules: [
        existing,
        {
          kind: 'hours',
          weekdays: [2],
          start: '10:00',
          end: '13:00',
          discountPercent: 20,
          staffIds: [staff.id],
          serviceIds: [],
        },
      ],
    });

    await button('Usuń tańsze godziny: wt. · 10:00–13:00').click();
    await button('Tak, usuń').click();
    await expect(page.getByText('Usunięto tańsze godziny.')).toBeVisible();
    await expect(page.getByText('Usługi: Strzyżenie')).toBeVisible();
    expect(await read('/happy-hours')).toMatchObject({ rules: [existing] });
  } finally {
    app.server.close();
  }
});
