import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { pl as business } from '../../mobile-business/src/locales/pl';
import { freshAddress } from './addresses';
import { signInForBooking } from './booking-account';
import { listTo, textOf, waitForEmail } from './mailpit';

/**
 * A salon on the real server, for the scenarios about one phone (J094–J096). `origin` is the
 * preview address of an app: it passes /v1 on to the API.
 */
export async function phoneSalon(api: APIRequestContext, origin: string, name: string) {
  const email = `phone-${randomUUID()}@example.com`;
  const password = randomUUID();
  let headers: Record<string, string> = freshAddress();
  async function call(method: 'get' | 'post' | 'put' | 'patch', path: string, data?: object) {
    const response = await api[method](origin + '/v1' + path, { headers, data });
    await expect(response, path).toBeOK();
    return response.status() === 204 ? undefined : await response.json();
  }
  await call('post', '/auth/register', { email, password, name: name + ' Owner' });
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = decodeURIComponent(/token=([^\s&]+)/.exec(mail.text)![1]!);
  await call('post', '/auth/verify-email', { token });
  const login = await call('post', '/auth/login', { email, password, clientType: 'mobile' });
  headers = { Authorization: `Bearer ${login.accessToken}` };
  const org = await call('post', '/organizations', { name });
  const location = await call('post', `/organizations/${org.id}/locations`, {
    name,
    addressLine: 'Testowa 1',
    city: 'Warszawa',
    postalCode: '00-001',
  });
  const base = `/organizations/${org.id}/locations/${location.id}`;
  const service = await call('post', base + '/services', {
    name: 'Strzyżenie',
    durationMinutes: 30,
    priceGrosze: 9000,
  });
  const staff = await call('post', base + '/staff', {
    displayName: 'Kasia',
    serviceIds: [service.id],
  });
  await call('put', `${base}/staff/${staff.id}/working-hours`, {
    days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      weekday,
      intervals: [{ start: '00:00', end: '24:00' }],
    })),
  });
  async function online(onlineBookingEnabled: boolean) {
    const { version } = await call('get', base);
    await call('patch', base, {
      version,
      onlineBookingEnabled,
      bookingTerms: 'Regulamin',
      privacyPolicy: 'Polityka',
    });
  }
  return {
    call,
    base,
    email,
    slug: location.slug as string,
    serviceId: service.id as string,
    staffId: staff.id as string,
    online,
    /** Every visit of the next days, held times left out. */
    async visits() {
      const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
      const { appointments } = await call('get', `${base}/calendar?from=${day(-1)}&to=${day(5)}`);
      return (
        appointments as {
          status: string;
          paidAt: string | null;
          customer: { name: string } | null;
        }[]
      ).filter((visit) => visit.status !== 'held');
    },
  };
}

/** Signs in to the salon's app with a code from the email. */
export async function signInSalon(page: Page, email: string) {
  const t = business.signIn;
  const subject = 'Kod logowania do aplikacji salonu';
  const before = new Set((await listTo(email)).map((mail) => mail.ID));
  await page.getByRole('textbox', { name: t.contact }).fill(email);
  await page.getByRole('button', { name: t.sendCode, exact: true }).click();
  const latest = async () =>
    (await listTo(email)).find((mail) => mail.Subject === subject && !before.has(mail.ID));
  await expect.poll(latest, { timeout: 20_000 }).toBeTruthy();
  const code = /\b(\d{6})\b/.exec(await textOf((await latest())!.ID))![1]!;
  await page.getByRole('textbox', { name: t.code, exact: true }).fill(code);
  await page.getByRole('button', { name: t.confirm, exact: true }).click();
  await expect(page.getByRole('tab', { name: business.navigation.calendar })).toBeVisible();
}

/** Client app: from the salon's link to the contact details with a held time. */
export async function holdFirstTime(page: Page, email: string) {
  await page.getByRole('button', { name: 'Umów wizytę', exact: true }).click();
  await signInForBooking(page, email);
  await page.getByRole('button', { name: /^Strzyżenie,/ }).click();
  const master = page.getByRole('button', { name: /^Kasia(?:,|$)/ });
  const time = page.getByRole('button', { name: /^\d{2}:\d{2}/ }).first();
  await expect(master.or(time).first()).toBeVisible();
  if (await master.isVisible()) await master.click();
  await time.click();
}

/** The person's phone shows another app for a while and comes back. */
export async function leaveFor(page: Page, minutes: number) {
  const show = (state: 'hidden' | 'visible') =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value });
      Object.defineProperty(document, 'hidden', { configurable: true, value: value === 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  await show('hidden');
  await page.clock.fastForward(minutes * 60_000);
  await show('visible');
}
