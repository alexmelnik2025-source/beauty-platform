import { expect, test, type Page } from '@playwright/test';
import { de } from '../lib/i18n/de';
import { pl } from '../lib/i18n/pl';
import { mockBookingSteps } from './booking-steps-fixture';

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
}

async function mockGuestVisit(page: Page, locale: 'pl' | 'de') {
  const context = page.context();
  const { slot, service, staff } = await mockBookingSteps(
    page,
    '11:00',
    { note: false, mood: false, drinks: [] },
    false,
    'guest',
  );
  const salon = {
    slug: 'studio-nz',
    name: 'Studio NZ',
    addressLine: 'Marszałkowska 1',
    city: 'Warszawa',
    postalCode: '00-001',
    phone: null,
  };
  const moved = { ...slot, time: '13:00', start: slot.date + 'T13:00:00+01:00' };
  let visit = {
    id: 'guest-visit',
    salon,
    service,
    staff,
    ...slot,
    end: slot.date + 'T11:30:00+01:00',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    status: 'confirmed',
    canChange: true,
    changeableUntil: slot.date + 'T10:00:00+01:00',
    awaitingApproval: false,
    discountGrosze: 0,
    wishQuestions: { note: false, mood: false, drinks: [] },
    canChangeWishes: false,
    wishes: { note: null, mood: null, drink: null },
    coupons: [],
  };
  const token = 'n104-visit';
  const endpoint = '**/v1/public/appointments/' + token;
  const base = '**/v1/public/locations/' + salon.slug;
  const hold = '**/v1/public/holds/nz';
  const email = 'guest@example.test';
  const code = '473821';
  const writes: string[] = [];
  context.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/v1/public/') && request.method() === 'POST') writes.push(path);
  });
  await page.route(base + '/holds', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      serviceId: service.id,
      staffId: staff.id,
      start: slot.start,
    });
    return route.fallback();
  });
  await page.route(hold + '/code', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      holdToken: 'token',
      email,
      locale,
      acceptTerms: true,
      codeChannel: 'email',
    });
    return route.fulfill({ json: { channel: 'email' } });
  });
  await page.route(hold + '/confirm', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      holdToken: 'token',
      code,
      signIn: false,
    });
    return route.fulfill({
      json: {
        appointment: visit,
        manageToken: token,
        signedIn: false,
        accountCreated: false,
      },
    });
  });
  await context.route('**/v1/**', (r) => r.fulfill({ json: { items: [] } }));
  await context.route(endpoint, (r) => r.fulfill({ json: visit }));
  await context.route(endpoint + '/products', (r) =>
    r.fulfill({
      json: {
        currency: 'PLN',
        canChange: false,
        reservations: [],
        available: [],
        totalGrosze: 0,
      },
    }),
  );
  await context.route(base + '/availability?*', (r) => {
    const query = new URL(r.request().url()).searchParams;
    expect(query.get('staffId')).toBe(staff.id);
    expect(query.get('serviceId')).toBe(service.id);
    return r.fulfill({ json: { slots: [moved] } });
  });
  await context.route(endpoint + '/reschedule', (r) => {
    expect(r.request().postDataJSON()).toEqual({ start: moved.start });
    visit = { ...visit, ...moved, end: slot.date + 'T13:30:00+01:00' };
    return r.fulfill({ json: visit });
  });
  await context.route(endpoint + '/cancel', (r) => {
    visit = { ...visit, status: 'cancelled', canChange: false };
    return r.fulfill({ json: visit });
  });
  return { salon, service, staff, slot, moved, email, code, token, writes, base, hold, endpoint };
}

async function guestJourney(page: Page, locale: 'pl' | 'de') {
  const t = { pl, de }[locale];
  const { salon, service, staff, slot, moved, email, code, token, writes, base, hold, endpoint } =
    await mockGuestVisit(page, locale);
  // Embedded booking keeps the guest signed out and opens management in a new tab.
  await page.goto('/' + locale + '/b/' + salon.slug + '?embed=1');
  const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
  await expect(page.getByRole('heading', { name: salon.name })).toBeVisible();
  await fits(page);
  await page.getByText(service.name, { exact: true }).click();
  await page.getByRole('button', { name: /Ola/ }).click();
  await expect(button(page, slot.time)).toBeVisible();
  await fits(page);
  await button(page, slot.time).click();
  await page.locator('#booking-name').fill('Nina Test');
  await page.locator('input[type=tel]').fill('600123456');
  await page.locator('input[type=email]').fill(email);
  await page.locator('#booking-terms').check();
  await fits(page);
  await button(page, t.booking.sendCode).click();
  await page.locator('#booking-code').fill(code);
  await button(page, t.booking.confirm).click();
  await expect(page.getByRole('heading', { name: t.booking.doneTitle })).toBeVisible();
  await expect(page.locator('.summary')).toContainText(slot.time);
  await expect(page.getByTestId('account-ready')).toHaveCount(0);
  await fits(page);

  const link = page.getByRole('link', { name: t.booking.manage });
  await expect(link).toHaveAttribute('href', '/' + locale + '/m/' + token);
  const opened = page.context().waitForEvent('page');
  await link.click();
  const manage = await opened;
  const summary = manage.locator('.summary');
  await expect(summary).toContainText(slot.time);
  await expect(summary).toContainText(service.name + ' · ' + staff.displayName);
  await button(manage, t.manage.move).click();
  await manage.getByText(moved.time, { exact: true }).click();
  await fits(manage);
  await button(manage, t.manage.moveYes).click();
  await expect(manage.getByRole('status')).toContainText(t.manage.moved);
  await manage.reload();
  await expect(summary).toContainText(moved.time);
  await button(manage, t.manage.cancel).click();
  await button(manage, t.manage.confirmCancel).click();
  await expect(manage.getByRole('status')).toContainText(t.manage.cancelled);
  await manage.reload();
  await expect(summary).toContainText(t.appointment.status.cancelled);
  await expect(summary).toContainText(moved.time);
  await expect(button(manage, t.manage.move)).toHaveCount(0);
  await expect(button(manage, t.manage.cancel)).toHaveCount(0);
  await fits(manage);
  expect(writes).toEqual(
    [
      base + '/holds',
      hold + '/code',
      hold + '/confirm',
      endpoint + '/reschedule',
      endpoint + '/cancel',
    ].map((path) => path.slice(2)),
  );
}

for (const locale of ['pl', 'de'] as const) {
  for (const width of [320, 390]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test.describe(`N104 guest ${locale} ${width} ${colorScheme}`, () => {
        test.use({ viewport: { width, height: 844 }, isMobile: true, colorScheme });
        test('book by code, move and cancel through the same public link', async ({ page }) => {
          await guestJourney(page, locale);
        });
      });
    }
  }
}
