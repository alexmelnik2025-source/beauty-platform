import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { addDays, todayIn } from '../../mobile-business/src/day';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { freshAddress } from './addresses';
import { expectAuditTextFits, useAuditPreview } from './audit-business';
import { stepCalendarDay } from './calendar-day-navigation';
import { waitForEmail } from './mailpit';
import { visitCheckout } from './visit-checkout';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true });
const url = useAuditPreview();
const v = DICTIONARIES.pl.visit;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

// Live holds occupy time without opening a card. Expired holds are excluded by the API.
// Cancelled visits disappear from the grid, so check the card while it is still open.
async function openCard(
  request: APIRequestContext,
  page: Page,
  scenario: 'confirmed' | 'free' | 'paid' | 'no_show',
) {
  const headers: Record<string, string> = freshAddress();
  async function post<T>(path: string, data: object): Promise<T> {
    const response = await request.post(path, { headers, data });
    await expect(response).toBeOK();
    return response.json();
  }
  const credentials = { email: `j003-${randomUUID()}@example.com`, password: randomUUID() };
  await post('/v1/auth/register', { ...credentials, name: 'Anna Nowak' });
  const mail = await waitForEmail(credentials.email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  expect(token).toBeTruthy();
  await post('/v1/auth/verify-email', { token: decodeURIComponent(token!) });
  const login = await post<{ accessToken: string; refreshToken: string }>('/v1/auth/login', {
    ...credentials,
    clientType: 'mobile',
  });
  headers.Authorization = `Bearer ${login.accessToken}`;
  type Id = { id: string };
  const org = await post<Id>('/v1/organizations', { name: 'Studio J003' });
  const locations = `/v1/organizations/${org.id}/locations`;
  const location = await post<Id>(locations, {
    name: 'Studio J003',
    addressLine: 'Bema 91',
    city: 'Warszawa',
    postalCode: '01-233',
  });
  const base = `${locations}/${location.id}`;
  const free = scenario === 'free';
  const state = free || scenario === 'paid' ? 'completed' : scenario;
  const service = await post<Id>(base + '/services', {
    name: 'Strzyżenie',
    priceGrosze: free ? 0 : 9000,
    durationMinutes: 45,
    bufferMinutes: 0,
  });
  const staff = await post<Id>(base + '/staff', {
    displayName: 'Kasia Nowak',
    serviceIds: [service.id],
  });
  const step = state === 'confirmed' ? 1 : -1;
  const date = addDays(todayIn('Europe/Warsaw'), step);
  const name = free ? 'Ewa ' + 'K'.repeat(96) : 'Jan Kowalski';
  const visit = await post<Id & { version: number }>(base + '/appointments', {
    serviceId: service.id,
    staffId: staff.id,
    start: date + 'T10:00:00Z',
    alreadyHappened: step === -1,
    paid: scenario === 'paid',
    allowOutsideHours: step === 1,
    customer: free
      ? { name, phone: '' }
      : { name, phone: '+48600003003', email: `jan-${randomUUID()}@example.com` },
  });
  const path = base + '/appointments/' + visit.id;
  if (state === 'no_show') await post(path + '/status', { version: visit.version, status: state });
  await page.addInitScript(
    (refresh) => localStorage.setItem('beauty.business.refreshToken', refresh),
    login.refreshToken,
  );
  await page.goto(url());
  await stepCalendarDay(page, step);
  await page
    .getByRole('button', { name: /Strzyżenie/ })
    .first()
    .click();
  await expect(page.getByText(v.status[state], { exact: true })).toBeVisible();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  await expect(async () => expectAuditTextFits(page.locator('#root'))).toPass({ timeout: 10000 });
  return async () => {
    const response = await request.get(path, { headers });
    await expect(response).toBeOK();
    return response.json();
  };
}

test('confirmed visit can be cancelled and booked again', async ({ page, request }) => {
  const read = await openCard(request, page, 'confirmed');
  await expect(button(page, v.move)).toBeVisible();
  await button(page, v.cancel).click();
  const reason = 'Zmiana planów klienta';
  await page.getByLabel(v.reason, { exact: true }).fill(reason);
  await button(page, v.cancel).click();
  await button(page, v.cancelYes).click();
  await expect(page.getByText(v.status.cancelled, { exact: true })).toBeVisible();
  await expect(page.getByText(reason, { exact: true })).toBeVisible();
  expect(await read()).toMatchObject({ status: 'cancelled', cancelReason: reason });
  await expectAuditTextFits(page.locator('#root'));
  await rebook(page);
});

test('completed walk-in without contacts opens checkout at zero', async ({ page, request }) => {
  await openCard(request, page, 'free');
  const checkout = visitCheckout(page);
  await checkout.open.click();
  await expect(checkout.method('cash')).toBeVisible();
  await expect(checkout.pay).toHaveAccessibleName(/^0,00\s*zł · Rozlicz$/);
});

test('the owner can undo payment on a completed visit without changing attendance', async ({
  page,
  request,
}) => {
  const read = await openCard(request, page, 'paid');
  expect((await read()).paidAt).toBeTruthy();
  await expect(visitCheckout(page).open).toHaveCount(0);
  await button(page, v.edit).click();
  await button(page, v.unmarkPaid).click();
  await page
    .getByTestId('visit-correction')
    .getByRole('button', { name: v.unpayYes, exact: true })
    .click();
  await expect(visitCheckout(page).open).toBeVisible();
  expect(await read()).toMatchObject({ status: 'completed', paidAt: null });
});

test('missed visit keeps the customer for rebooking', async ({ page, request }) => {
  await openCard(request, page, 'no_show');
  await rebook(page);
});

async function rebook(page: Page) {
  await expect(visitCheckout(page).open).toHaveCount(0);
  await button(page, v.bookAgain).click();
  await expect(page.getByRole('heading', { name: 'Nowa wizyta' })).toBeVisible();
  await expect(page.getByText('Jan Kowalski · +48600003003')).toBeVisible();
  await expect(page.getByText('✓ Strzyżenie · 45 min')).toBeVisible();
  await expect(page.getByText('✓ Kasia Nowak')).toBeVisible();
}
