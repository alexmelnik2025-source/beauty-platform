import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import type { TimeBlockList, TimeOffList } from '../../mobile-business/src/api';
import { freshAddress } from './addresses';
import { stepCalendarDay } from './calendar-day-navigation';
import { waitForEmail } from './mailpit';
import { openBusinessTeamHours, serveApp } from './mobile-app';
import { pickDay, saveDates } from './schedule-form';
import { openWeek } from './calendar-panel';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

async function openSalon(request: APIRequestContext, page: Page, displayName: string) {
  const email = 'j008-' + randomUUID() + '@example.com';
  const password = randomUUID();
  const address = freshAddress();
  const headers: Record<string, string> = { ...address };
  async function post(url: string, data: object) {
    const response = await request.post(url, { headers, data });
    await expect(response).toBeOK();
    return response;
  }
  await post('/v1/auth/register', { email, password, name: 'Anna Owner' });
  const mail = await waitForEmail(email, /Potwierdź adres/);
  await post('/v1/auth/verify-email', {
    token: decodeURIComponent(/token=([^\s&]+)/.exec(mail.text)![1]!),
  });
  const login = await (
    await post('/v1/auth/login', { email, password, clientType: 'mobile' })
  ).json();
  headers.Authorization = 'Bearer ' + login.accessToken;
  const org = await (await post('/v1/organizations', { name: 'Studio J008' })).json();
  const locations = '/v1/organizations/' + org.id + '/locations';
  const location = await (
    await post(locations, {
      name: 'Studio J008',
      city: 'Warszawa',
      addressLine: 'Testowa 1',
      postalCode: '00-001',
    })
  ).json();
  const base = locations + '/' + location.id;
  const staff = await (await post(base + '/staff', { displayName })).json();
  async function list<T>(path: string): Promise<T> {
    const response = await request.get(base + path, { headers });
    await expect(response).toBeOK();
    return response.json();
  }
  await page.setExtraHTTPHeaders(address);
  await page.goto(app.url);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.getByLabel('E-mail lub telefon').fill(email);
  await button('Wyślij kod').click();
  const code = await waitForEmail(email, /Kod logowania do aplikacji salonu/);
  await page.getByLabel('Kod', { exact: true }).fill(/\b(\d{6})\b/.exec(code.text)![1]!);
  await button('Zaloguj się').click();
  await expect(page.getByTestId('calendar-date')).toBeVisible();
  await page.addStyleTag({ content: 'html { -webkit-text-size-adjust: 200% !important; }' });
  await openWeek(page);
  const today = (await page
    .getByTestId(/^week-\d{4}-\d{2}-\d{2}$/)
    .getAttribute('data-testid'))!.slice(5);
  const date = (days: number) =>
    new Date(Date.parse(today + 'T12:00Z') + days * 86400000).toISOString().slice(0, 10);
  return { button, list, date, staffId: staff.id as string };
}

test('removing a weekly salon series preserves the specialist’s single block', async ({
  page,
  request,
}) => {
  const { button, list, date, staffId } = await openSalon(request, page, 'Anna');
  const blocks = async () =>
    (await list<TimeBlockList>('/time-blocks?from=' + date(1) + '&to=' + date(15))).filter(
      (b) => !b.deleted,
    );
  expect(await blocks()).toEqual([]);
  await stepCalendarDay(page, 1);
  async function openBlock() {
    await button('Działania kalendarza').click();
    await button('Zablokuj czas').click();
    await expect(page.getByLabel('Od 12:00')).toBeVisible();
  }
  await openBlock();
  await page.getByLabel('Powód (np. przerwa)').fill('Przerwa');
  await button('Zablokuj').click();
  await expect(
    page.getByText('Czas zablokowany — klienci nie zapiszą się w tych godzinach.'),
  ).toBeVisible();
  const single = await blocks();
  expect(single).toMatchObject([
    { staffId, reason: 'Przerwa', date: date(1), time: '12:00', seriesId: null },
  ]);
  await stepCalendarDay(page, 1);
  await openBlock();
  await button('Cały salon').click();
  await button('Powtarzaj co tydzień').click();
  for (let i = 0; i < 6; i++) await button('Tydzień mniej').click();
  await page.getByLabel('Powód (np. przerwa)').fill('Szkolenie');
  await button('Zablokuj').click();
  await expect(page.getByText('Zablokowano 2 razy, co tydzień.')).toBeVisible();
  const made = await blocks();
  const seriesId = made[1]?.seriesId;
  expect(seriesId).toEqual(expect.any(String));
  expect(made).toMatchObject([
    single[0],
    ...[2, 9].map((day) => ({
      date: date(day),
      time: '12:00',
      reason: 'Szkolenie',
      staffId: null,
      seriesId,
    })),
  ]);
  const entry = page.getByRole('button', { name: /Zablokowany czas .*Szkolenie.*12:00–13:00/ });
  await entry.first().click();
  await button('Usuń całą serię').click();
  await button('Tak, usuń serię').click();
  await expect(page.getByText('Seria odblokowana.')).toBeVisible();
  await expect(entry).toHaveCount(0);
  expect(await blocks()).toEqual(single);
  await stepCalendarDay(page, -1);
  await expect(
    page.getByRole('button', { name: /Zablokowany czas .*Przerwa.*12:00–13:00/ }).first(),
  ).toBeVisible();
});

test('two full days off without a note for a specialist with an 80-character name', async ({
  page,
  request,
}) => {
  const name = 'Anna ' + 'K'.repeat(75);
  const { button, date, list, staffId } = await openSalon(request, page, name);
  const off = () => list<TimeOffList>('/staff/' + staffId + '/time-off');
  expect(await off()).toEqual([]);
  await openBusinessTeamHours(page);
  await button(name).click();
  await button('Wolne lub urlop').click();
  await pickDay(page, date(1));
  await pickDay(page, date(2));
  await saveDates(page).click();
  await expect(page.getByText('Wolne zapisane.', { exact: false })).toBeVisible();
  expect(await off()).toMatchObject([
    { start: date(1) + 'T00:00', end: date(3) + 'T00:00', note: null },
  ]);
  await page.getByRole('button', { name: /^Usuń: / }).click();
  await expect(page.getByText('Usunąć to wolne?')).toBeVisible();
  await button('Tak, usuń').click();
  await expect(page.getByText('Czas odblokowany.')).toBeVisible();
  await expect(page.getByText('Wolne i urlopy', { exact: true })).toHaveCount(0);
  expect(await off()).toEqual([]);
});
