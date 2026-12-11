import { openVisitsSignIn } from './client-tabs';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { formatDay } from '../../mobile-client/src/format';
import { expectAuditTextFits } from './audit-business';
import { serveApp } from './mobile-app';
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const today = '2026-12-03';
const service = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Strzyżenie',
  durationMinutes: 30,
  priceGrosze: 7000,
  priceFromGrosze: 7000,
  priceToGrosze: 7000,
};
const salon = {
  slug: 'studio',
  name: 'Studio KO',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  city: 'Warszawa',
  addressLine: 'Prosta 1',
  postalCode: '00-001',
  languages: [],
  todayHours: { date: today, intervals: [] },
  openingHours: [],
  photos: [],
  categories: [],
  services: [service],
  staff: [
    {
      id: 'ola',
      displayName: 'Ola',
      serviceIds: [service.id],
      prices: [],
      languages: [],
      specialties: [],
      rating: null,
      reviewCount: 0,
    },
  ],
};
const base = '**/v1/public/locations/' + salon.slug;
const waitlist = '**/v1/client/waitlist';

function reply(page: Page, path: string, json: unknown) {
  return page.route(path, (route) => route.fulfill({ json }));
}

async function scale(sample: Locator) {
  await expect(sample).toBeVisible();
  const { original, enlarged } = await sample.evaluate((element) => {
    document.getElementById('ko-text-scale')?.remove();
    const original = parseFloat(getComputedStyle(element).fontSize);
    const style = document.createElement('style');
    style.id = 'ko-text-scale';
    style.textContent = '* { -webkit-text-size-adjust: 130% !important }';
    document.head.append(style);
    return { original, enlarged: parseFloat(getComputedStyle(element).fontSize) };
  });
  expect(enlarged).toBeCloseTo(original * 1.3, 1);
}

async function expectTranslated(screen: Locator) {
  const snapshot = await screen.ariaSnapshot();
  expect(snapshot).not.toMatch(/\b(?:signIn|waitlist|book|visits|error)\.[A-Za-z][A-Za-z0-9_.]*/);
}

async function target(control: Locator) {
  const box = await control.evaluate((element) => {
    element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    const { x, width, height } = element.getBoundingClientRect();
    return { x, width, height };
  });
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual(control.page().viewportSize()!.width + 1);
}

for (const [locale, width] of [
  ['pl', 320],
  ['pl', 1280],
  ['en', 320],
  ['uk', 320],
  ['ru', 320],
] as const) {
  test.describe(locale + ' ' + width, () => {
    test.use({ locale, viewport: { width, height: 844 }, isMobile: true });
    const t = DICTIONARIES[locale];
    test('validates the recipient, preserves the code on retry and gates resend by expiry', async ({
      page,
    }) => {
      const start = new Date(today + 'T12:00:00Z');
      await page.clock.install({ time: start });
      await page.clock.pauseAt(new Date(+start + 1000));
      const emailAddress = 'ko@example.com';
      const sends: unknown[] = [];
      let second: Route | undefined;
      await reply(page, '**/v1/public/locations?*', { items: [], openNowCount: 0 });
      await page.route('**/v1/client/auth/code', (route) => {
        sends.push(route.request().postDataJSON());
        if (sends.length === 2) {
          second = route;
          return;
        }
        return route.fulfill({ json: { codeExpiresAt: new Date(+start + 6000).toISOString() } });
      });
      let verifies = 0;
      await page.route('**/v1/client/auth/verify', (route) => {
        verifies++;
        if (verifies === 1) return route.abort('connectionreset');
        return route.fulfill({
          status: verifies === 2 ? 400 : 410,
          json: { error: { code: verifies === 2 ? 'INVALID_CODE' : 'CODE_EXPIRED' } },
        });
      });
      await page.goto(app.url);
      await openVisitsSignIn(page);
      const email = page.getByRole('textbox', { name: t.signIn.email, exact: true });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await scale(email);
      await target(email);
      await target(button(t.signIn.sendCode));
      for (const invalid of ['', 'bad@', '+48 600 111 222']) {
        await email.fill(invalid);
        await email.press('Enter');
        await expect(email).toHaveAccessibleDescription('! ' + t.signIn.badEmail);
        await expect(email).toBeFocused();
      }
      await expectTranslated(page.locator('#root'));
      expect(sends).toEqual([]);
      await email.fill(emailAddress);
      await button(t.signIn.sendCode).click();
      const code = page.getByRole('textbox', { name: t.signIn.code });
      const resend = button(t.signIn.resend);
      await target(code);
      await target(resend);
      await expect(resend).toBeDisabled();
      await code.fill('012345');
      await button(t.signIn.confirm).click();
      await expect(page.getByRole('alert')).toHaveText(t.error.network);
      await expect(code).toHaveValue('012345');
      await button(t.retry).click();
      await expect(code).toHaveAccessibleDescription('! ' + t.signIn.badCode);
      await expect(code).toBeFocused();
      await page.clock.fastForward(5000);
      await expect(resend).toBeEnabled();
      await code.fill('654321');
      await code.press('Enter');
      await expect(code).toHaveAccessibleDescription('! ' + t.signIn.newCodeNeeded);
      await expectAuditTextFits(page.getByRole('alert'));
      await resend.dblclick({ force: true });
      await expect.poll(() => Boolean(second), { intervals: [10, 25, 50] }).toBe(true);
      await expect(resend).toBeDisabled();
      await second!.fulfill({ json: { codeExpiresAt: new Date(+start + 66000).toISOString() } });
      await expect(code).toHaveValue('');
      await expect(resend).toBeDisabled();
      await expectTranslated(page.locator('#root'));
      expect(sends).toEqual(Array(2).fill({ email: emailAddress, locale }));
    });

    test('corrects automatic booking phone errors, joins and leaves the waiting list', async ({
      page,
    }) => {
      await page.clock.setFixedTime(new Date(today + 'T10:00:00Z'));
      await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ko-session'));
      await reply(page, '**/v1/client/me', { id: 'ko', email: 'ko@example.com', locale });
      await reply(page, '**/v1/client/appointments?scope=*', { items: [] });
      await reply(page, base, salon);
      await reply(page, base + '/availability?*', { slots: [] });
      const phones: string[] = [];
      const entry = {
        id: 'ko-entry',
        salon,
        serviceId: service.id,
        serviceName: service.name,
        staffId: null,
        staffName: null,
        date: today,
        status: 'waiting',
        autoBook: true,
      };
      let joined = false;
      await page.route(waitlist, (route) =>
        route.fulfill({ json: { items: joined ? [entry] : [] } }),
      );
      await page.route(waitlist + '/locations/studio', (route) => {
        const body = route.request().postDataJSON();
        expect(body).toMatchObject({ name: 'Anna', autoBook: true, date: today, locale });
        phones.push(body.phone);
        if (phones.length === 1)
          return route.fulfill({
            status: 400,
            json: {
              error: {
                code: 'VALIDATION_ERROR',
                details: [{ path: 'phone', message: 'invalid phone' }],
              },
            },
          });
        joined = true;
        return route.fulfill({ json: { alreadyWaiting: false } });
      });
      await Promise.all([
        page.waitForResponse(base + '/availability?*'),
        page.goto(app.url + '/' + locale + '/b/studio?service=' + service.id),
      ]);
      await page.getByRole('button', { name: t.waitlist.open }).click();
      const panel = page.getByRole('region', { name: t.waitlist.title });
      await scale(panel.getByRole('heading'));
      const name = panel.getByRole('textbox', { name: t.book.name });
      const auto = panel.getByRole('switch', { name: t.waitlist.autoBook });
      const day = panel.getByRole('button', {
        name: t.waitlist.wait + ': ' + formatDay(today, locale),
        exact: true,
      });
      await target(name);
      await name.fill('Anna');
      await target(auto);
      await auto.check();
      const phone = panel.getByRole('textbox', { name: t.book.phone });
      await target(phone);
      await target(day);
      for (const value of ['', 'bad', '600 111 222']) {
        await phone.fill(value);
        await day.click();
        await expect(phone).toHaveAccessibleDescription('! ' + t.waitlist.phoneForAuto);
        await expect(phone).toBeFocused();
        await expectAuditTextFits(panel.getByRole('alert'));
      }
      await phone.fill('600 111 333');
      await day.click();
      await expect(panel.getByRole('status')).toHaveText(
        fill(t.waitlist.joinedAuto, { day: formatDay(today, locale) }),
      );
      await expectTranslated(panel);
      expect(phones).toEqual(['+48600111222', '+48600111333']);
      await page.getByRole('button', { name: t.book.back, exact: true }).click();
      await page.getByRole('tab', { name: t.appTitle, exact: true }).click();
      const leave = page.getByRole('button', {
        name: t.waitlist.leave + ': ' + service.name + ', ' + formatDay(today, locale),
      });
      await scale(leave.getByText(t.waitlist.leave, { exact: true }));
      await target(leave);
      const cancellations: Route[] = [];
      await page.route(waitlist + '/ko-entry/cancel', (route) => {
        expect(route.request().method()).toBe('POST');
        cancellations.push(route);
      });
      await leave.click();
      const prompt = page.getByRole('alertdialog', { name: t.waitlist.leaveAsk });
      await expect(prompt.getByRole('heading', { name: t.waitlist.leaveAsk })).toBeFocused();
      const no = prompt.getByRole('button', { name: t.visit.cancelNo, exact: true });
      const yes = prompt.getByRole('button', { name: t.waitlist.leaveYes, exact: true });
      await target(no);
      await target(yes);
      await no.click();
      await expect(prompt).toHaveCount(0);
      await expect(leave).toBeFocused();
      expect(cancellations).toHaveLength(0);
      await leave.press('Enter');
      await yes.evaluate((button: HTMLElement) => {
        button.click();
        button.click();
      });
      await expect.poll(() => cancellations.length, { intervals: [10, 25, 50] }).toBe(1);
      await expect(leave).toBeDisabled();
      await cancellations[0]!.fulfill({ json: { ...entry, status: 'cancelled' } });
      await expect(leave).toHaveCount(0);
      await expect(page.getByRole('tab', { name: t.visits.upcoming })).toBeFocused();
      expect(cancellations).toHaveLength(1);
      await expect(page.getByText(t.visits.emptyUpcoming, { exact: true })).toBeVisible();
    });
  });
}
