import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

async function newSalon(request: APIRequestContext) {
  const email = `notif-c-${randomUUID()}@example.com`;
  const password = randomUUID();
  const headers = freshAddress();
  await expect(
    await request.post('/v1/auth/register', {
      headers,
      data: { email, password, name: 'Anna' },
    }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  expect(token).toBeTruthy();
  await expect(
    await request.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token!) } }),
  ).toBeOK();
  const login = await request.post('/v1/auth/login', {
    headers,
    data: { email, password, clientType: 'mobile' },
  });
  await expect(login).toBeOK();
  const auth = { Authorization: 'Bearer ' + (await login.json()).accessToken };
  const org = await request.post('/v1/organizations', {
    headers: auth,
    data: { name: 'Salon KV' },
  });
  await expect(org).toBeOK();
  const location = await request.post(`/v1/organizations/${(await org.json()).id}/locations`, {
    headers: auth,
    data: { name: 'Salon KV', addressLine: 'Testowa 1', city: 'Warszawa', postalCode: '00-001' },
  });
  await expect(location).toBeOK();
  return { email, password, headers };
}

for (const width of [320, 1280]) {
  test(`birthday and winback settings persist and preview at ${width}px`, async ({
    page,
    request,
  }) => {
    const owner = await newSalon(request);
    await page.setViewportSize({ width, height: 900 });
    await page.setExtraHTTPHeaders(owner.headers);
    await page.goto('/pl/login');
    await page.getByLabel('E-mail').fill(owner.email);
    await page.getByLabel('Hasło').fill(owner.password);
    await page.getByRole('button', { name: 'Zaloguj się' }).click();
    await expect(page).toHaveURL(/\/pl\/app/);
    await page.goto('/pl/app/online-booking?s=rebook');
    const birthday = page.getByRole('group', { name: 'Urodziny klienta' });
    const winback = page.getByRole('group', { name: 'Dawno Cię nie było' });
    const discount = birthday.getByLabel('Rabat urodzinowy');
    const validity = birthday.getByLabel('Ważność rabatu');
    const days = winback.getByRole('spinbutton');
    const message = winback.getByRole('textbox');
    const save = page.getByRole('button', { name: 'Zapisz', exact: true });
    for (const group of [birthday, winback]) {
      await expect(group.getByRole('checkbox')).not.toBeChecked();
      await group.getByRole('checkbox').check();
    }
    await discount.fill('25');
    await validity.fill('0');
    await save.click();
    await expect(validity).toBeFocused();
    await expect(validity).toHaveAccessibleDescription('! Wpisz liczbę od 1 do 365.');
    await validity.fill('14');
    await days.fill('75');
    await message.fill('Zapraszamy ponownie do salonu!');
    await page.route(
      '**/v1/organizations/*/locations/*',
      (route) =>
        route.request().method() === 'PATCH'
          ? route.fulfill({
              status: 400,
              json: { error: { code: 'VALIDATION_ERROR', details: [{ path: 'winbackDays' }] } },
            })
          : route.fallback(),
      { times: 1 },
    );
    await save.click();
    await expect(days).toHaveAccessibleDescription('! Wpisz liczbę od 1 do 365.');
    await days.fill('76');
    await save.click();
    await expect(page.getByText('Zapisano', { exact: true }).first()).toBeVisible();
    await page.reload();
    await expect(birthday.getByRole('checkbox')).toBeChecked();
    await expect(winback.getByRole('checkbox')).toBeChecked();
    await expect(discount).toHaveValue('25');
    await expect(validity).toHaveValue('14');
    await expect(days).toHaveValue('76');
    await expect(message).toHaveValue('Zapraszamy ponownie do salonu!');
    for (const [group, content] of [
      [birthday, 'Twój prezent urodzinowy: 25%'],
      [winback, 'Zapraszamy ponownie do salonu!'],
    ] as const) {
      await group.getByRole('button', { name: 'Podgląd' }).click();
      const dialog = page.getByRole('dialog', { name: 'Podgląd' });
      await expect(dialog).toContainText(content);
      await dialog.getByRole('button', { name: 'Zamknij' }).click();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  });
}
