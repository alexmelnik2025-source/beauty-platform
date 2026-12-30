import { expect, test, type Page, type Route } from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { serveApp, openBusinessMenu, openBusinessTeamHours } from './mobile-app';
import { visitCheckout } from './visit-checkout';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app.server.close());
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });

test('sign-in moves keyboard focus to the code and back to the saved contact', async ({ page }) => {
  await page.route('**/v1/auth/code', (route) => route.fulfill({ json: { channel: 'email' } }));
  await page.goto(app.url);
  await scaleAuditText(page, page.getByRole('heading', { name: pl.signIn.title }));
  const contact = page.getByRole('textbox', { name: pl.signIn.contact });
  await contact.fill('owner@example.org');
  await contact.press('Enter');
  await expect(page.getByRole('textbox', { name: pl.signIn.code })).toBeFocused();
  await button(page, pl.signIn.otherContact).click();
  await expect(contact).toBeFocused();
  await expect(contact).toHaveValue('owner@example.org');
});

test('reopening an empty inbox offline offers a retry that finds a new notice', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const limits: string[] = [];
  await page.route('**/v1/me/notifications?*', (route) => {
    const limit = new URL(route.request().url()).searchParams.get('limit')!;
    limits.push(limit);
    if (limit === '1') return route.abort('internetdisconnected');
    return route.fulfill({
      json:
        limits.length === 1
          ? []
          : [
              {
                id: 'new',
                organizationId: 'org',
                appointmentId: null,
                read: false,
                type: 'appointment.cancelled',
                data: {
                  locationId: 'loc',
                  date: '2026-11-30',
                  time: '12:00',
                  by: 'client',
                  staffName: 'Anna',
                  serviceName: 'Broda',
                },
              },
            ],
    });
  });
  await page.goto(app.url);
  await openBusinessMenu(page, pl.notifications.open);
  await scaleAuditText(page, page.getByRole('heading', { name: pl.notifications.title }));
  await expectAuditTextFits(page.getByText(pl.notifications.empty));
  const refresh = button(page, pl.offline.retry);
  await expect(refresh).toHaveCount(0);
  await button(page, pl.notifications.back).click();
  await openBusinessMenu(page, pl.notifications.open);
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toContainText(
    pl.offline.title,
  );
  await expect(page.getByText(pl.notifications.empty)).toHaveCount(0);
  await refresh.click();
  await expectAuditTextFits(button(page, pl.notifications.readAll));
  await expect(
    page.getByRole('button', { name: new RegExp(pl.notifications.unread) }),
  ).toBeVisible();
  expect(limits).toEqual(['100', '1', '100']);
});

test('a late copy confirmation belongs to the chosen specialist', async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.goto(app.url);
  await page.route('**' + auditBase + '/staff', (route) =>
    route.fulfill({
      json: [
        { id: 'a', displayName: 'Anna', active: true },
        { id: 'b', displayName: 'Beata', active: true },
      ],
    }),
  );
  const copied: string[] = [];
  let release!: () => void;
  const writing = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.exposeFunction('copyBookingLink', async (url: string) => {
    copied.push(url);
    await writing;
  });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'share', { value: undefined });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: Reflect.get(window, 'copyBookingLink') },
    });
  });
  await openBusinessMenu(page, pl.bookingLink.open);
  await page.getByRole('button', { name: pl.navigation.more, exact: true }).click();
  await scaleAuditText(
    page,
    page.getByRole('heading', { name: pl.bookingLink.title, exact: true }),
  );
  await button(page, 'Anna').click();
  const share = button(page, pl.bookingLink.staffQrShare);
  try {
    await share.dblclick();
    await expect.poll(() => copied.length).toBe(1);
    expect(new URL(copied[0]!).searchParams.get('staff')).toBe('a');
    await button(page, 'Beata').click();
  } finally {
    release();
  }
  await expect(share).toBeEnabled();
  await expect(page.getByText(pl.bookingLink.copied)).toHaveCount(0);
  await share.click();
  await expectAuditTextFits(page.getByText(pl.bookingLink.copied));
  expect(new URL(copied[1]!).searchParams.get('staff')).toBe('b');
});

test('waitlist retry stays busy until the recovered empty list arrives', async ({ page }) => {
  await installAuditSession(page, 'owner');
  let retry: Route | undefined;
  let reads = 0;
  await page.route('**' + auditBase + '/waitlist?*', (route) => {
    if (++reads === 1) return route.abort('internetdisconnected');
    retry = route;
  });
  await page.goto(app.url);
  await page.getByTestId('calendar-summary-action').click();
  await page.getByRole('button', { name: new RegExp(pl.day.waiting + '$') }).click();
  const section = page.getByLabel(pl.waitlist.title, { exact: true });
  await scaleAuditText(page, section.getByRole('heading'));
  const refresh = button(page, pl.offline.retry);
  await refresh.dblclick();
  await expect(refresh).toBeDisabled();
  await expect.poll(() => reads).toBe(2);
  await retry!.fulfill({
    json: { items: [], from: new URL(retry!.request().url()).searchParams.get('from') },
  });
  await expect(section.getByRole('heading')).toHaveText(pl.waitlist.title + ' (0)');
  await expect(section.getByRole('status')).toHaveCount(0);
});

test('staff profile retries independently and links the empty-name error to its input', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  await page.route('**/working-hours', (route) =>
    route.fulfill({ json: { timezone: 'Europe/Warsaw', weekly: [], overrides: [] } }),
  );
  await page.route('**/time-off', (route) => route.fulfill({ json: [] }));
  await page.goto(app.url);
  await openBusinessTeamHours(page);
  await page.route('**' + auditBase + '/services', (route) => route.abort('internetdisconnected'), {
    times: 1,
  });
  await button(page, 'Anna').click();
  const retry = button(page, pl.offline.retry);
  await scaleAuditText(
    page,
    page.getByRole('heading', { name: pl.staffProfile.title, exact: true }),
  );
  await expect(retry).toBeVisible();
  await retry.click();
  await button(page, pl.staffProfile.edit).click();
  const name = page.getByRole('textbox', { name: pl.staffProfile.name });
  const save = button(page, pl.staffProfile.save);
  await name.fill(' ');
  await save.click();
  await expect(name).toHaveAccessibleDescription('! ' + pl.staffProfile.noName);
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expectAuditTextFits(page.getByRole('alert'));
  await name.fill('Alicja');
  await expect(name).not.toHaveAttribute('aria-invalid', 'true');
  let pending: Route | undefined;
  let writes = 0;
  await page.route('**' + auditBase + '/staff/staff', (route) => {
    writes++;
    pending = route;
  });
  await save.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect(save).toBeDisabled();
  await expect.poll(() => writes).toBe(1);
  await pending!.abort('internetdisconnected');
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(name).toHaveValue('Alicja');
  await save.click();
  await expect.poll(() => writes).toBe(2);
  await pending!.fulfill({
    json: {
      id: 'staff',
      displayName: 'Alicja',
      active: true,
      version: 2,
      specialties: [],
      serviceIds: [],
      bio: null,
    },
  });
  await expect(page.getByRole('status').filter({ hasText: pl.staffProfile.saved })).toBeVisible();
});

test('a lost hand-over response refreshes the sale after the server confirms hand-over', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const date = '2026-11-30';
  await page.clock.setFixedTime(new Date(date + 'T12:30:00Z'));
  const path = auditBase + '/appointments/visit';
  const visit = {
    id: 'visit',
    date,
    time: '12:00',
    version: 1,
    start: date + 'T11:00:00Z',
    end: date + 'T11:30:00Z',
    status: 'completed',
    customer: { id: 'customer', name: 'Ewa' },
    service: { id: 'service', name: 'Broda' },
    staff: { id: 'staff', displayName: 'Anna' },
    priceGrosze: 8000,
    durationMinutes: 30,
    paidAt: null,
    tipGrosze: 0,
  };
  const name = 'Szampon do włosów farbowanych';
  let handed = false;
  let writes = 0;
  await page.route('**' + auditBase + '/calendar?*', (route) =>
    route.fulfill({
      json: {
        from: date,
        to: date,
        location: { id: 'loc', name: 'Studio DR', timezone: 'Europe/Warsaw', currency: 'PLN' },
        staff: [],
        appointments: [visit],
      },
    }),
  );
  await page.route('**' + path, (route) => route.fulfill({ json: visit }));
  await page.route('**' + path + '/reservations', (route) =>
    route.fulfill({
      json: {
        reservations: [
          { id: 'r', name, quantity: 1, totalGrosze: 3500, status: handed ? 'handed' : 'reserved' },
        ],
        toHandGrosze: handed ? 0 : 3500,
      },
    }),
  );
  await page.route('**' + path + '/reservations/r/hand-over', (route) => {
    handed = true;
    writes++;
    return route.abort('connectionreset');
  });
  await page.route('**' + auditBase + '/products', (route) =>
    route.fulfill({ json: { products: [], sold30Days: [] } }),
  );
  await page.route('**' + path + '/products', (route) =>
    route.fulfill({
      json: {
        sales: handed
          ? [
              {
                id: 'sale',
                productId: null,
                name,
                quantity: 1,
                unitPriceGrosze: 3500,
                totalGrosze: 3500,
              },
            ]
          : [],
        totalGrosze: handed ? 3500 : 0,
      },
    }),
  );
  await page.goto(app.url);
  await page.getByRole('button', { name: /Ewa · Broda/ }).click();
  const section = page.getByTestId('visit-to-hand');
  await scaleAuditText(page, section.getByRole('heading'));
  const give = button(page, fill(pl.products.toHandGiveFor, { name }));
  await expectAuditTextFits(give);
  await give.click();
  await button(page, pl.businessMenu.orders.confirmHand).evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect(section.getByText(pl.products.toHandHanded)).toBeVisible();
  await expect(section.getByRole('alert')).toHaveCount(0);
  await visitCheckout(page).openProducts();
  await expect(button(page, fill(pl.products.removeSaleFor, { name }))).toBeVisible();
  expect(writes).toBe(1);
});
