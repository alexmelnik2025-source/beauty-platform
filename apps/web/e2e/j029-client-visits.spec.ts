import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Locator } from '@playwright/test';
import { addDays, formatDay, todayIn, zonedToInstant } from '../lib/time';
import { freshAddress } from './addresses';
import { signInForBooking } from './booking-account';
import { openVisitsSignIn } from './client-tabs';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

const timezone = 'Europe/Warsaw';
const consultation =
  'Konsultacja przed koloryzacją i indywidualny dobór pielęgnacji włosów bardzo długich';
const stylist = 'Aleksandra Katarzyna Wiśniewska-Kowalczyk';

test.use({
  baseURL: process.env.API_URL ?? 'http://localhost:4000',
  viewport: { width: 320, height: 740 },
  isMobile: true,
});

async function salon(api: APIRequestContext, name: string) {
  const email = 'j029-owner-' + randomUUID() + '@example.com';
  const password = randomUUID();
  const headers = freshAddress();
  async function post<T>(path: string, data: object): Promise<T> {
    const response = await api.post(path, { headers, data });
    await expect(response).toBeOK();
    return response.json();
  }
  await post('/v1/auth/register', { email, password, name: 'Jan Nowak' });
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await post('/v1/auth/verify-email', { token: decodeURIComponent(token) });
  const login = await post<{ accessToken: string }>('/v1/auth/login', {
    email,
    password,
    clientType: 'mobile',
  });
  headers.Authorization = 'Bearer ' + login.accessToken;
  const org = await post<{ id: string }>('/v1/organizations', { name });
  const locations = '/v1/organizations/' + org.id + '/locations';
  const location = await post<{ id: string; version: number }>(locations, {
    name,
    city: 'Warszawa',
    addressLine: 'Krótka 12',
    postalCode: '00-001',
    onlineBookingEnabled: true,
    bookingTerms: 'Regulamin rezerwacji wizyty w salonie.',
    privacyPolicy: 'Dane służą do obsługi wizyty w salonie.',
  });
  const base = locations + '/' + location.id;
  return { base, headers, version: location.version, post };
}

async function seed(
  api: APIRequestContext,
  studio: Awaited<ReturnType<typeof salon>>,
  email: string,
) {
  const { base, headers, post } = studio;
  const service = (name: string, priceGrosze: number) =>
    post<{ id: string; version: number }>(base + '/services', {
      name,
      priceGrosze,
      durationMinutes: 30,
    });
  const cut = await service('Strzyżenie', 8500);
  const free = await service(consultation, 0);
  const staff = await post<{ id: string }>(base + '/staff', {
    displayName: stylist,
    serviceIds: [cut.id, free.id],
  });
  await expect(
    await api.put(base + '/staff/' + staff.id + '/working-hours', {
      headers,
      data: {
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          intervals: [{ start: '10:00', end: '10:30' }],
        })),
      },
    }),
  ).toBeOK();
  await expect(
    await api.put(base + '/review-settings', {
      headers,
      data: { version: 0, enabled: true, requestHours: 2 },
    }),
  ).toBeOK();
  const today = todayIn(timezone);
  const original = addDays(today, 3);
  const target = addDays(today, 4);
  const start = (date: string) => new Date(zonedToInstant(date, 600, timezone)).toISOString();
  const visit = {
    staffId: staff.id,
    customer: { name: 'Anna Nowak', email, phone: '+48600111029' },
  };
  await post(base + '/appointments', {
    ...visit,
    serviceId: cut.id,
    start: start(addDays(today, -1)),
    alreadyHappened: true,
  });
  await post(base + '/appointments', { ...visit, serviceId: free.id, start: start(original) });
  // The salon no longer offers the completed service. Its history and review remain available.
  await expect(
    await api.patch(base + '/services/' + cut.id, {
      headers,
      data: { version: cut.version, active: false },
    }),
  ).toBeOK();
  return { original, target };
}

async function tap(action: Locator) {
  await action.scrollIntoViewIfNeeded();
  await expect(action).toBeInViewport({ ratio: 1 });
  await action.click();
}

test('J029: review a completed visit, move and cancel a free consultation at double text size', async ({
  page,
  request,
}) => {
  const run = randomUUID();
  const email = 'j029-client-' + run + '@example.com';
  const name = 'Studio J029 ' + run.slice(0, 8);
  const studio = await salon(request, name);
  const app = await serveApp('mobile-client');
  try {
    const { original, target } = await seed(request, studio, email);
    await page.setExtraHTTPHeaders(freshAddress());
    await page.goto(app.url);
    await openVisitsSignIn(page);
    await signInForBooking(page, email);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const upcoming = button('10:00 ' + consultation + ', ' + name);
    const past = button('10:00 Strzyżenie, ' + name);
    await expect(upcoming).toBeVisible();
    const sample = upcoming.getByText(consultation);
    const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const normal = await size();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    expect(await size()).toBeCloseTo(normal * 2, 1);

    await test.step('Save a review and read it back', async () => {
      await page.getByRole('tab', { name: 'Minione' }).click();
      await expect(past).toContainText('Odbyła się');
      await expect(button('Powtórz')).toBeHidden();
      await tap(past);
      await expect(page.getByText(/85\s*zł/).first()).toBeVisible();
      const review = page.getByRole('region', { name: 'Twoja opinia' });
      await tap(review.getByRole('radio', { name: '5 z 5' }));
      const words = 'Dziękuję za strzyżenie!';
      await review.getByLabel('Kilka słów (opcjonalnie)').fill(words);
      await tap(button('Wyślij opinię'));
      await expect(review.getByRole('status')).toHaveText('Dziękujemy za opinię!');
      await button('‹ Wróć').click();
      await past.click();
      await expect(review.getByLabel('5 z 5')).toBeVisible();
      await expect(review.getByText(words)).toBeVisible();
      await button('‹ Wróć').click();
    });

    const day = (date: string) => formatDay(date, 'pl');
    const heading = (date: string) =>
      page.getByRole('heading', { name: '10:00 · ' + day(date), exact: true });
    await test.step('Move the free visit and reopen it from the list', async () => {
      await page.getByRole('tab', { name: 'Nadchodzące' }).click();
      await tap(upcoming);
      await expect(heading(original)).toBeVisible();
      await expect(
        page.getByText(stylist, { exact: false }).filter({ visible: true }).first(),
      ).toBeVisible();
      await expect(page.getByText(/^0\s*zł$/).first()).toBeVisible();
      await tap(button('Zmień termin'));
      await tap(button(day(target)));
      await tap(button('10:00'));
      await expect(page.getByRole('alertdialog')).toContainText(day(target) + ', godz. 10:00');
      await tap(button('Tak, przenieś'));
      await expect(heading(target)).toBeVisible();
      await button('‹ Wróć').click();
      await upcoming.click();
      await expect(heading(target)).toBeVisible();
    });

    await test.step('Cancel the moved visit and verify the empty upcoming list', async () => {
      await tap(button('Odwołaj wizytę'));
      await expect(page.getByRole('alertdialog')).toContainText(day(target) + ', godz. 10:00');
      await tap(button('Tak, odwołaj'));
      await expect(page.getByText('Odwołana', { exact: true })).toBeVisible();
      await expect(button('Zmień termin')).toBeHidden();
      await button('‹ Wróć').click();
      await expect(page.getByText('Nie masz zaplanowanych wizyt.')).toBeVisible();
      await expect(upcoming).toBeHidden();
    });
  } finally {
    app.server.close();
    await expect(
      await request.patch(studio.base, {
        headers: studio.headers,
        data: { version: studio.version, onlineBookingEnabled: false },
      }),
    ).toBeOK();
  }
});
