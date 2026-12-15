import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { enlargeText } from './app-audit-client-fixture';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const appUrl = useAuditPreview();
const date = '2026-12-15';
const visit = {
  id: 'visit',
  date,
  time: '12:00',
  start: date + 'T11:00:00Z',
  end: date + 'T11:30:00Z',
  status: 'completed',
  version: 1,
  durationMinutes: 30,
  paidAt: null,
  priceGrosze: 8000,
  tipGrosze: 0,
  staff: { id: 'staff', displayName: 'Anna' },
  customer: { id: 'ewa', name: 'Ewa' },
  service: { id: 'cut', name: 'Strzyżenie' },
};
const visitPath = auditBase + '/appointments/visit';
const order = {
  id: 'item',
  appointmentId: visit.id,
  name: 'Szampon do włosów farbowanych',
  quantity: 2,
  totalGrosze: 4898,
  clientName: visit.customer.name,
  staffName: visit.staff.displayName,
  visitDate: date,
  visitTime: visit.time,
};

async function mockVisit(page: Page) {
  await page.clock.setFixedTime(new Date(date + 'T14:00:00Z'));
  const location = { id: 'loc', name: 'Studio DR', timezone: 'Europe/Warsaw', currency: 'PLN' };
  const reads: Record<string, unknown> = {
    [auditBase + '/calendar']: { from: date, location, staff: [], appointments: [visit] },
    [auditBase + '/waitlist']: { items: [] },
    [auditBase + '/products']: { products: [], sold30Days: [] },
    [visitPath]: visit,
    [visitPath + '/photos']: { items: [] },
    [visitPath + '/coupons']: { tier: null, applied: [], available: [] },
    [visitPath + '/products']: { sales: [], totalGrosze: 0 },
    [visitPath + '/gift-voucher-payments']: { totalGrosze: 0, payments: [] },
  };
  await page.route('**' + auditBase + '/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return path in reads ? route.fulfill({ json: reads[path] }) : route.fallback();
  });
}

async function checkLayout(scope: Locator) {
  await expect(scope).not.toContainText('undefined');
  await expectAuditTextFits(scope);
  for (const button of await scope.getByRole('button').all()) {
    await expect(button).toHaveAccessibleName(/\S/);
    const box = await button.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
}

for (const locale of ['pl', 'ru'] as const) {
  for (const width of [320, 390]) {
    test.describe(locale + ' at ' + width + 'px with 130% text', () => {
      test.use({ viewport: { width, height: 844 }, isMobile: true, locale });
      const t = DICTIONARIES[locale];
      const o = t.businessMenu.orders;
      for (const role of ['owner', 'staff'] as const) {
        test(role + ' hands over a reservation on a visit', async ({ page }) => {
          await installAuditSession(page, role);
          await mockVisit(page);
          const path = '**' + visitPath + '/reservations';
          let reserved = false;
          await page.route(path, (route) =>
            route.fulfill({
              json: {
                reservations: reserved ? [{ ...order, status: 'reserved' }] : [],
                toHandGrosze: reserved ? order.totalGrosze : 0,
              },
            }),
          );
          await page.route(path + '/item/hand-over', (route) => {
            expect(route.request().method()).toBe('POST');
            return route.fulfill({
              json: { reservations: [{ ...order, status: 'handed' }], toHandGrosze: 0 },
            });
          });
          await page.goto(appUrl());
          const open = page.getByRole('button', { name: /Ewa.*Strzyżenie/ });
          const response = page.waitForResponse(path);
          await open.click();
          await (await response).finished();
          await enlargeText(page.getByRole('heading', { name: '12:00–12:30' }), width);
          const section = page.getByTestId('visit-to-hand');
          await expect(section).toHaveCount(0);
          await page.getByRole('button', { name: t.visit.back, exact: true }).click();
          reserved = true;
          await open.click();
          const give = section.getByRole('button', {
            name: fill(t.products.toHandGiveFor, { name: order.name }),
            exact: true,
          });
          await expect(give).toBeVisible();
          await checkLayout(section);
          await give.click();
          await expect(section.getByText(t.products.toHandHanded, { exact: true })).toBeVisible();
          await expect(give).toHaveCount(0);
          await checkLayout(section);
        });

        test(role + ' retries shop orders and hands over an order', async ({ page }) => {
          await installAuditSession(page, role, { manageShop: true });
          let status: 'reserved' | 'handed' = 'reserved';
          let failRead = true;
          await page.route('**' + auditBase + '/shop/reservations?*', (route) => {
            if (failRead) return route.fulfill({ status: 500, json: { code: 'INTERNAL_ERROR' } });
            const open = new URL(route.request().url()).searchParams.get('status') === 'open';
            const waiting = status === 'reserved';
            return route.fulfill({
              json: {
                currency: 'PLN',
                openCount: Number(waiting),
                orders:
                  open === waiting
                    ? [{ ...order, status, canHandOver: waiting, canCancel: waiting }]
                    : [],
              },
            });
          });
          await page.route('**' + visitPath + '/reservations/item/hand-over', (route) => {
            expect(route.request().method()).toBe('POST');
            status = 'handed';
            return route.fulfill({
              json: { reservations: [{ ...order, status }], toHandGrosze: 0 },
            });
          });
          await page.goto(appUrl());
          await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
          const button = (name: string) => page.getByRole('button', { name, exact: true });
          await button(o.title).click();
          const heading = page.getByRole('heading', { name: o.title, exact: true });
          await enlargeText(heading, width);
          const screen = heading.locator('..');
          const alert = screen.getByRole('alert');
          await expect(alert).toHaveCount(1);
          await expect(alert).toHaveText(t.error.generic);
          await expect(screen.getByText(t.error.generic, { exact: true })).toHaveCount(1);
          await checkLayout(screen);
          failRead = false;
          await button(t.day.refresh).click();
          const row = screen.getByRole('group', { name: /Ewa/ });
          await expect(row.getByText(order.clientName, { exact: true })).toBeVisible();
          await expect(alert).toHaveCount(0);
          await checkLayout(screen);
          await row.getByRole('button', { name: o.handOver, exact: true }).click();
          await expect(screen.getByRole('status')).toHaveText(o.emptyOpen);
          await checkLayout(screen);
          await button(o.tabDone).click();
          await expect(row.getByText(o.handed, { exact: true })).toBeVisible();
          await expect(row.getByRole('button', { name: o.handOver })).toHaveCount(0);
          await checkLayout(screen);
        });
      }
    });
  }
}
