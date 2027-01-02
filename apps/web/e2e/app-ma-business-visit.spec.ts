import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import type { AppointmentDetail, VisitCoupons } from '../../mobile-business/src/api';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import { auditBase, expectAuditTextFits, installAuditSession } from './audit-business';
import { serveApp } from './mobile-app';

const date = '2026-12-05';
const path = auditBase + '/appointments/ma';
const v = pl.visit;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const visitRow = (page: Page) => page.getByRole('button', { name: /Ewa Konstancja.*Strzyżenie/ });

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

async function openVisit(
  page: Page,
  status: AppointmentDetail['status'],
  {
    upcoming = false,
    staff = false,
    reserved = false,
    owedGrosze = 0,
    coupons = { tier: null, applied: [], available: [] },
  }: {
    upcoming?: boolean;
    staff?: boolean;
    reserved?: boolean;
    owedGrosze?: number;
    coupons?: VisitCoupons;
  } = {},
) {
  const now = new Date(date + (upcoming ? 'T10:59:00Z' : 'T14:00:00Z'));
  await page.clock.install({ time: now });
  await page.clock.pauseAt(new Date(+now + 1000));
  await installAuditSession(page, staff ? 'staff' : 'owner');
  const visit = {
    id: 'ma',
    version: 1,
    date,
    time: '12:00',
    start: date + 'T11:00:00Z',
    end: date + 'T11:30:00Z',
    status,
    service: { id: 'cut', name: 'Strzyżenie i modelowanie bardzo długich włosów' },
    staff: { id: 'staff', displayName: 'Anna' },
    customer: { id: 'ewa', name: 'Ewa Konstancja Kowalska-Nowakowska' },
    durationMinutes: 30,
    paidAt: null,
    priceGrosze: 1001,
    owedGrosze,
    tipGrosze: 0,
    discountGrosze: 0,
  };
  const location = { id: 'loc', name: 'Studio MA', timezone: 'Europe/Warsaw', currency: 'PLN' };
  const reads: Record<string, unknown> = {
    [auditBase + '/calendar']: { from: date, location, staff: [], appointments: [visit] },
    [auditBase + '/waitlist']: { items: [] },
    [auditBase + '/products']: { products: [], sold30Days: [] },
    [path]: visit,
    [path + '/photos']: { items: [] },
    [path + '/coupons']: coupons,
    [path + '/gift-voucher-payments']: { totalGrosze: 0, payments: [] },
    [path + '/products']: { sales: [], totalGrosze: 0 },
    [path + '/reservations']: {
      reservations: reserved
        ? [{ id: 'r', status: 'reserved', name: 'Olejek', quantity: 1, totalGrosze: 2500 }]
        : [],
      toHandGrosze: reserved ? 2500 : 0,
    },
  };
  await page.route('**' + auditBase + '/**', (route) => {
    const key = new URL(route.request().url()).pathname;
    return route.request().method() === 'GET' && key in reads
      ? route.fulfill({ json: reads[key] })
      : route.fallback();
  });
  await page.goto(app.url);
  await visitRow(page).press('Enter');
  const heading = page.getByRole('heading', { name: '12:00–12:30' });
  await expect(heading).toBeVisible();
  const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
  expect(await size()).toBeCloseTo(before * 1.3, 1);
  return visit;
}

async function doubleTap(control: Locator) {
  await expect(control).toBeEnabled();
  await control.evaluate((element: HTMLElement) => {
    element.click();
    element.click();
  });
}

async function expectTarget(control: Locator) {
  const box = (await control.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(control.page().viewportSize()!.width);
}

for (const width of [320, 1280]) {
  test.describe(`Polish visit at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });
    test('a specialist can mark their own visit as missed when it starts', async ({ page }) => {
      const visit = await openVisit(page, 'confirmed', { upcoming: true, staff: true });
      await expectAuditTextFits(page.getByText(visit.customer.name, { exact: true }));
      await expectAuditTextFits(page.getByText(visit.service.name, { exact: false }).last());
      await expect(button(page, v.cancel)).toBeVisible();
      await expect(button(page, v.markNoShow)).toHaveCount(0);
      await expect(page.getByText(pl.clients.coupons + ' (0)')).toHaveCount(0);
      await expect(page.getByTestId('visit-to-hand')).toHaveCount(0);
      await page.clock.fastForward(59000);
      await expect(button(page, v.cancel)).toBeVisible();
      await expect(button(page, v.move)).toHaveCount(0);
      const missed = button(page, v.markNoShow);
      await expectTarget(missed);
      const writes: Route[] = [];
      await page.route('**' + path + '/status', (r) => {
        writes.push(r);
      });
      await doubleTap(missed);
      await expect.poll(() => writes.length).toBe(1);
      expect(writes[0]!.request().postDataJSON()).toEqual({ version: 1, status: 'no_show' });
      Object.assign(visit, { version: 2, status: 'no_show' });
      await writes[0]!.fulfill({ json: visit });
      await expect(page.getByText(v.status.no_show, { exact: true })).toBeVisible();
      expect(writes).toHaveLength(1);
    });
    test('cancellation reports an empty reason and keeps the reason offline', async ({ page }) => {
      const visit = await openVisit(page, 'confirmed', { upcoming: true });
      const cancel = button(page, v.cancel);
      await cancel.click();
      await cancel.click();
      const reason = page.getByRole('textbox', { name: v.reason });
      await expect(reason).toHaveAccessibleDescription('! ' + v.badReason);
      const client = page.getByRole('radio', { name: v.client, exact: true });
      await expectTarget(client);
      await client.click();
      await expect(client).toBeChecked();
      await reason.fill('Na prośbę klientki');
      await cancel.click();
      const yes = button(page, v.cancelYes);
      let writes = 0;
      await page.route('**' + path + '/cancel', (r) => {
        expect(r.request().postDataJSON()).toEqual({
          version: 1,
          reason: 'Na prośbę klientki',
          cancelledBy: 'customer',
        });
        if (++writes === 1) return r.abort('connectionreset');
        Object.assign(visit, {
          status: 'cancelled',
          cancelReason: 'Na prośbę klientki',
          version: 2,
        });
        return r.fulfill({ json: visit });
      });
      await doubleTap(yes);
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        pl.offline.title,
      );
      await expect(reason).not.toHaveAccessibleDescription(/Brak połączenia/);
      await expect(reason).toHaveValue('Na prośbę klientki');
      await expect(client).toBeChecked();
      await doubleTap(yes);
      await expect(page.getByText(v.status.cancelled, { exact: true })).toBeVisible();
      await expect(page.getByText('Na prośbę klientki', { exact: true })).toBeVisible();
      expect(writes).toBe(2);
    });
    test('one tap pays only the missed visits', async ({ page }) => {
      const visit = await openVisit(page, 'completed', { owedGrosze: 7499 });
      const debt = page.getByText(/Nieodbyte wizyty: 74,99\s*zł/);
      await expect(debt).toBeVisible();
      await expectAuditTextFits(debt);
      const paid = button(page, v.noShowsPaid);
      await expectTarget(paid);
      let writes = 0;
      await page.route('**' + path + '/no-shows-paid', (r) => {
        expect(r.request().postDataJSON()).toEqual({ version: 1 });
        writes++;
        Object.assign(visit, { version: 2, owedGrosze: null });
        return r.fulfill({ json: visit });
      });
      await doubleTap(paid);
      await expect(paid).toHaveCount(0);
      await expect(debt).toHaveCount(0);
      await expect(
        page.getByRole('button', { name: new RegExp(pl.checkout.settle) }),
      ).toBeVisible();
      expect(writes).toBe(1);
    });
    test('a completed visit supports coupon retry and one handover', async ({ page }) => {
      const c = v.coupons;
      const offer = {
        id: 'o',
        code: 'AB12-CD34',
        name: 'Rabat',
        kind: 'discount_percent',
        version: 1,
        discountPercent: 10,
        discountGrosze: 100,
        expiresAt: null,
        problem: null,
      } as const;
      const coupons: VisitCoupons = { tier: null, applied: [], available: [offer] };
      const visit = await openVisit(page, 'completed', { coupons, reserved: true });
      const field = page.getByRole('textbox', { name: c.code, exact: true });
      const apply = button(page, c.useCode);
      await expectTarget(field);
      await field.fill('!');
      await apply.click();
      await expect(field).toHaveAccessibleDescription('! ' + c.error.notFound);
      await field.fill('ab12 cd34');
      let writes = 0;
      await page.route('**' + path + '/coupons', (r) => {
        if (r.request().method() === 'GET') return r.fulfill({ json: coupons });
        expect(r.request().postDataJSON()).toEqual({ version: 1, code: offer.code });
        if (++writes === 1) return r.abort('connectionreset');
        coupons.applied = [offer];
        coupons.available = [];
        Object.assign(visit, { discountGrosze: 100, version: 2 });
        return r.fulfill({ json: visit });
      });
      await doubleTap(apply);
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        pl.offline.title,
      );
      await expect(field).not.toHaveAccessibleDescription(/Brak połączenia/);
      await expect(field).toHaveValue('ab12 cd34');
      await doubleTap(apply);
      await expect(button(page, fill(c.removeOne, { code: offer.code }))).toBeVisible();
      await expect(field).toHaveValue('');
      expect(writes).toBe(2);
      const hand = button(page, fill(pl.products.toHandGiveFor, { name: 'Olejek' }));
      await expectTarget(hand);
      let handed = 0;
      await page.route('**' + path + '/reservations/r/hand-over', (r) => {
        handed++;
        return r.fulfill({
          json: {
            reservations: [
              { id: 'r', status: 'handed', quantity: 1, name: 'Olejek', totalGrosze: 2500 },
            ],
            toHandGrosze: 0,
          },
        });
      });
      await hand.click();
      expect(handed).toBe(0);
      await doubleTap(button(page, pl.businessMenu.orders.confirmHand));
      await expect(page.getByText(pl.products.toHandHanded, { exact: true })).toBeVisible();
      expect(handed).toBe(1);
    });
  });
}
for (const locale of ['en', 'uk', 'ru'] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    test('shows translated visit actions and product labels', async ({ page }) => {
      await openVisit(page, 'confirmed', { reserved: true });
      const t = DICTIONARIES[locale];
      await expect(button(page, t.visit.markNoShow)).toBeVisible();
      await expect(page.getByRole('heading', { name: t.products.toHandTitle })).toBeVisible();
      await expect(page.getByText(t.clients.coupons + ' (0)')).toHaveCount(0);
    });
  });
}
