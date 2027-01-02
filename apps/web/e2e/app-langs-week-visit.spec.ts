import { stepCalendarDay } from './calendar-day-navigation';
import { seedBusinessLocale } from './business-locale';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';
import { openMonth, openWeek } from './calendar-panel';

const zone = 'Europe/Warsaw';
const salonName = 'Studio Fryzjerskie przy Starym Rynku';

async function prepareVisits(api: APIRequestContext) {
  const address = freshAddress();
  const email = `aw-${randomUUID()}@example.com`;
  const account = { email, password: randomUUID() };
  await expect(
    await api.post('/v1/auth/register', {
      headers: address,
      data: { ...account, name: 'Salon Owner' },
    }),
  ).toBeOK();
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)![1]!;
  await expect(
    await api.post('/v1/auth/verify-email', {
      headers: address,
      data: { token: decodeURIComponent(token) },
    }),
  ).toBeOK();
  const login = await api.post('/v1/auth/login', {
    headers: address,
    data: { ...account, clientType: 'mobile' },
  });
  await expect(login).toBeOK();
  const { accessToken, refreshToken } = await login.json();
  const headers = { ...address, Authorization: `Bearer ${accessToken}` };
  async function create(path: string, data: Record<string, unknown>): Promise<string> {
    const response = await api.post(path, {
      headers,
      data,
    });
    await expect(response).toBeOK();
    return (await response.json()).id;
  }
  const org = await create('/v1/organizations', { name: salonName });
  const locations = `/v1/organizations/${org}/locations`;
  const location = await create(locations, {
    name: salonName,
    addressLine: 'Testowa 1',
    city: 'Warszawa',
    postalCode: '00-001',
  });
  const base = `${locations}/${location}`;
  const serviceId = await create(`${base}/services`, {
    name: 'Strzyżenie',
    priceGrosze: 8000,
    durationMinutes: 30,
  });
  const staffId = await create(`${base}/staff`, {
    displayName: 'Anna Nowak',
    serviceIds: [serviceId],
  });
  const now = new Date();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(now);
  const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
  for (const [hour, name] of [
    ['08', 'Jan'],
    ['10', 'Adam'],
  ] as const) {
    const response = await api.post(`${base}/appointments`, {
      headers,
      data: {
        serviceId,
        staffId,
        start: `${yesterday}T${hour}:00:00Z`,
        alreadyHappened: true,
        customer: { name, phone: `+486001002${hour}` },
      },
    });
    await expect(response).toBeOK();
    if (name === 'Adam') {
      const { id, version } = await response.json();
      await expect(
        await api.post(`${base}/appointments/${id}/status`, {
          headers,
          data: { version, status: 'no_show' },
        }),
      ).toBeOK();
    }
  }
  const monday = new Date(today);
  monday.setUTCDate(monday.getUTCDate() + 8 - (monday.getUTCDay() || 7));
  await create(`${base}/appointments`, {
    start: `${monday.toISOString().slice(0, 10)}T08:00:00Z`,
    serviceId,
    staffId,
    allowOutsideHours: true,
    customer: { name: 'Ewa Lis', phone: '+48600100200' },
  });
  return { monday, now, refreshToken };
}

// The Expo web bundle specifies font sizes in pixels. Scale its rules once,
// including text mounted later, and verify the setting on a rendered heading.
async function enlargeText(page: Page, heading: Locator) {
  await expect(heading).toBeVisible();
  const fontSize = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const original = await fontSize();
  await page.evaluate(() => {
    for (const sheet of document.styleSheets) {
      for (const rule of sheet.cssRules) {
        if (!(rule instanceof CSSStyleRule)) continue;
        for (const property of ['font-size', 'line-height']) {
          const value = rule.style.getPropertyValue(property);
          if (value.endsWith('px'))
            rule.style.setProperty(property, `${parseFloat(value) * 1.3}px`);
        }
      }
    }
  });
  expect(await fontSize()).toBeCloseTo(original * 1.3, 1);
}

async function fits(label: Locator) {
  await expect(label).toBeVisible();
  const inside = await label.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el);
    return (
      box.left >= 0 &&
      box.right <= 320 &&
      el.scrollWidth <= el.clientWidth + 1 &&
      [...range.getClientRects()].every(
        (line) =>
          line.left >= box.left - 1 &&
          line.right <= box.right + 1 &&
          line.top >= box.top - 1 &&
          line.bottom <= box.bottom + 1,
      )
    );
  });
  expect(inside, label.toString()).toBe(true);
}

async function sameRow(controls: Locator[]) {
  const boxes = await Promise.all(
    controls.map(async (control) => {
      await fits(control);
      return (await control.boundingBox())!;
    }),
  );
  let right = 0;
  let center: number | undefined;
  for (const box of boxes) {
    expect(box.x).toBeGreaterThanOrEqual(right);
    const middle = box.y + box.height / 2;
    if (center !== undefined) expect(Math.abs(center - middle)).toBeLessThanOrEqual(1);
    right = box.x + box.width;
    center = middle;
  }
}

const languages = [
  ['en', 'en-GB'],
  ['uk', 'uk-UA'],
  ['ru', 'ru-RU'],
] as const;
let salons: Awaited<ReturnType<typeof prepareVisits>>[];
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async ({ request }) => {
  salons = await Promise.all(languages.map(() => prepareVisits(request)));
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

for (const [index, [lang, locale]] of languages.entries()) {
  test.describe(locale, () => {
    test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale, timezoneId: zone });
    test('week, visit statuses and inline block errors with 130% text', async ({ page }) => {
      const { monday, now, refreshToken } = salons[index]!;
      const { day, week, visit, blocks, navigation } = DICTIONARIES[lang];
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const text = (value: string) => page.getByText(value, { exact: true });
      await seedBusinessLocale(page);
      await page.addInitScript(
        (token) => localStorage.setItem('beauty.business.refreshToken', token),
        refreshToken,
      );
      await page.clock.setFixedTime(now);
      await Promise.all([page.waitForResponse('**/staff'), page.goto(app.url)]);
      // The staff picker replaces a label above Week and moves the button on a narrow screen.
      await expect(button(`${navigation.specialist}: ${navigation.allStaff}`)).toBeVisible();
      await openWeek(page);
      await button(week.open).click();
      const heading = page.getByRole('heading', { name: week.open });
      await enlargeText(page, heading);
      await button(week.next).click();
      const format = new Intl.DateTimeFormat(locale, {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC',
      });
      const dates = Array.from({ length: 7 }, (_, i) =>
        format.format(monday.getTime() + i * 86_400_000),
      );
      const dayButton = (date: string) =>
        page.getByRole('button', { name: new RegExp('^' + date) });
      await Promise.all(dates.map((date) => fits(dayButton(date))));
      const range = page.getByLabel(`${dates[0]} – ${dates[6]}`, { exact: true });
      const dayMonth = new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'long',
        timeZone: 'UTC',
      });
      const sunday = new Date(monday.getTime() + 6 * 86_400_000);
      const first =
        monday.getUTCMonth() === sunday.getUTCMonth()
          ? monday.getUTCDate()
          : dayMonth.format(monday);
      await expect(range).toHaveText(first + '–' + dayMonth.format(sunday));
      await Promise.all([
        sameRow([button(week.back), text(salonName)]),
        fits(heading),
        sameRow([button(week.title), button(week.month)]),
        fits(range),
        sameRow([button(week.previous), range.locator('..'), button(week.next)]),
      ]);
      await dayButton(dates[0]!).click();
      await page.getByRole('button', { name: /Ewa Lis · Strzyżenie/ }).click();
      await fits(text(visit.status.confirmed));
      await button(visit.cancel).click();
      await page.getByRole('textbox', { name: visit.reason }).fill('Zmiana planów');
      await button(visit.cancel).click();
      await button(visit.cancelYes).click();
      await fits(text(visit.status.cancelled));
      await button(visit.back).click();

      await button(day.actions).click();
      await button(blocks.add).click();
      await fits(page.getByRole('heading', { name: blocks.add }));
      const end = page.getByRole('group', { name: blocks.to, exact: true });
      const earlier = button(`${blocks.to}: ${blocks.earlier}`);
      await earlier.click({ clickCount: 4 });
      const reason = page.getByRole('textbox', { name: blocks.reason });
      await reason.fill('   ');
      await button(blocks.save).click();
      await expect(end).toHaveAccessibleDescription(`! ${blocks.badRange}`);
      await expect(reason).toHaveAccessibleDescription(`! ${blocks.reasonRequired}`);
      await fits(page.getByRole('alert').filter({ hasText: blocks.badRange }));
      await fits(page.getByRole('alert').filter({ hasText: blocks.reasonRequired }));
      await reason.fill('Szkolenie');
      await expect(reason).toHaveAttribute('aria-invalid', 'false');
      await expect(end).toHaveAccessibleDescription(`! ${blocks.badRange}`);
      await button(`${blocks.to}: ${blocks.later}`).click();
      await expect(page.getByRole('alert')).toHaveCount(0);
      await button(blocks.repeat).click();
      await fits(text(blocks.repeatHint));
      await button(blocks.once).click();
      await button(blocks.save).click();
      await expect(text(blocks.added)).toBeVisible();

      await openMonth(page);
      await button(day.today).click();
      await stepCalendarDay(page, -1);
      await page.getByTestId('calendar-summary-action').click();
      await expect(button(day.tillClose)).toBeVisible();
      await page.getByTestId('day-summary-back').click();
      for (const [name, status] of [
        ['Jan', visit.status.completed],
        ['Adam', visit.status.no_show],
      ] as const) {
        await page.getByRole('button', { name: new RegExp(`${name} · Strzyżenie`) }).click();
        await expect(button(visit.back)).toBeVisible();
        // The calendar keeps the same name mounted behind the visit.
        await expect(text(name).filter({ visible: true })).toBeVisible();
        await fits(text(status));
        await button(visit.back).click();
      }
    });
  });
}
