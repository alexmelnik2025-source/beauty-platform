import { expect, test } from '@playwright/test';
import { addStaff, createSalon, json, registerOwner, signInCabinet, warsawDay } from './web-salon';

for (const [lost, recovery] of [
  ['organization', 'retry'],
  ['location', 'retry'],
  ['location', 'reload'],
] as const) {
  test(`${recovery} after losing the ${lost} response creates just one company and salon`, async ({
    browser,
    request,
  }) => {
    const owner = await registerOwner(request);
    const page = await signInCabinet(browser, owner);
    await page.getByLabel('Nazwa firmy').fill('Studio Rzeka');
    await page.getByLabel('Ulica i numer').fill('Testowa 7');
    await page.getByLabel('Miasto').fill('Warszawa');
    await page.getByLabel('Kod pocztowy').fill('01-234');
    const create = page.getByRole('button', { name: 'Utwórz salon' });
    const path =
      lost === 'organization' ? '**/v1/organizations' : '**/v1/organizations/*/locations';
    await page.route(
      path,
      async (route) => {
        expect((await route.fetch()).status()).toBe(201);
        await route.abort();
      },
      { times: 1 },
    );
    await create.click();
    await expect(page.locator('#onboarding-submit-error')).toBeVisible();
    if (recovery === 'reload') await page.reload();
    else await create.click();
    await page.waitForURL(/\/app\/calendar/);
    const get = async (path: string) =>
      json<{ id: string }[]>(await request.get(path, { headers: owner.auth }));
    const companies = await get('/v1/organizations');
    expect(companies).toHaveLength(1);
    expect(await get(`/v1/organizations/${companies[0]!.id}/locations`)).toHaveLength(1);
    await page.context().close();
  });
}

test('every online specialist needs hours and a Polish salon with base texts needs no legal step', async ({
  browser,
  request,
}) => {
  const salon = await createSalon(request, {
    onlineBookingEnabled: false,
    phone: '+48600111222',
    bookingTerms: null,
    privacyPolicy: null,
  });
  await salon.patch(salon.org, { nip: '1234567890', address: 'Testowa 7, 01-234 Warszawa' });
  const service = await salon.post(`${salon.base}/services`, {
    name: 'Test',
    priceGrosze: 5000,
    durationMinutes: 30,
  });
  await addStaff(salon, 'Ada', [service.id]);
  const zosia = await salon.post(`${salon.base}/staff`, {
    displayName: 'Zosia',
    serviceIds: [service.id],
  });
  await salon.post(`${salon.base}/staff`, { displayName: 'Ewa', serviceIds: [] });
  const page = await signInCabinet(browser, salon);
  const card = page.getByTestId('setup-steps');
  await expect(card).toBeVisible();
  await expect(card).not.toContainText('regulamin');
  await expect(card.getByRole('link', { name: /godziny pracy/ })).toBeVisible();
  await salon.put(`${salon.base}/staff/${zosia.id}/working-hours`, {
    days: [{ weekday: 4, intervals: [{ start: '09:00', end: '17:00' }] }],
  });
  await page.reload();
  await expect(card.getByRole('link')).toHaveCount(1);
  await expect(card.getByRole('link', { name: /Włącz rezerwację/ })).toBeVisible();
  await page.context().close();
});

test('a visit leaves unfinished steps visible until the owner hides them', async ({
  browser,
  request,
}) => {
  const salon = await createSalon(request, { onlineBookingEnabled: false });
  const service = await salon.post(`${salon.base}/services`, {
    name: 'Test',
    priceGrosze: 5000,
    durationMinutes: 30,
  });
  const staff = await addStaff(salon, 'Ada', [service.id]);
  await salon.post(`${salon.base}/appointments`, {
    staffId: staff.id,
    serviceId: service.id,
    start: warsawDay(1) + 'T09:00:00Z',
    customer: { name: 'Iga Test', phone: '+48600111234' },
  });
  const page = await signInCabinet(browser, salon);
  await page.goto('/pl/app/calendar?date=' + warsawDay(1));
  await expect(page.getByText('Iga Test').first()).toBeVisible();
  const card = page.getByTestId('setup-steps');
  await expect(card).toBeVisible();
  await page.setViewportSize({ width: 320, height: 844 });
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  await card.getByRole('button', { name: 'Ukryj pierwsze kroki' }).click();
  await expect(card).toHaveCount(0);
  const other = await salon.post(`${salon.org}/locations`, {
    name: 'Studio Las',
    addressLine: 'Testowa 1',
    city: 'Warszawa',
    postalCode: '01-233',
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/pl/app/calendar');
  await page.waitForLoadState('networkidle');
  await expect(card).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Salon', exact: true }).selectOption(other.id);
  await expect(card.getByRole('link')).toHaveCount(5);
  await page.context().close();
});
