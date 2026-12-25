import { visitProductsWords } from '../../mobile-client/src/screens/visitProductsWords';
import { openClientTab } from './client-tabs';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
  type Locator,
} from '@playwright/test';
import { formatDay } from '../../mobile-client/src/format';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { freshAddress } from './addresses';
import { auditLocales } from './app-audit-client-fixture';
import { createRoleSalon } from './app-roles-business-fixture';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';

type Visit = { id: string; version: number; time: string; date: string; service: { name: string } };
type Reservation = { id: string; productId: string; quantity: number; status: string };
async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK();
  return response.json();
}

// Scope the clock and the simulated hourly expiry to rows created by this test.
function fixtureSql(statement: string, id: string) {
  execFileSync(
    'psql',
    [process.env.DATABASE_URL!.split('?')[0]!, '-X', '-v', 'ON_ERROR_STOP=1', '-v', 'id=' + id],
    { input: statement },
  );
}

let api: APIRequestContext;
let app: Awaited<ReturnType<typeof serveApp>>;
let location: string;
let onlineVersion: number | undefined;
let salonName: string;
let owner: { Authorization: string };
let specialist: { Authorization: string };
let staffId: string;
let serviceId: string;

test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({
    baseURL: process.env.API_URL ?? 'http://localhost:4000',
    extraHTTPHeaders: freshAddress(),
  });
  const salon = await createRoleSalon(api);
  owner = { Authorization: 'Bearer ' + (await salon.login('owner')).accessToken };
  specialist = { Authorization: 'Bearer ' + (await salon.login('staff')).accessToken };
  const [site] = await json<{ id: string; name: string; version: number }[]>(
    await api.get(salon.base + '/locations', { headers: owner }),
  );
  location = salon.base + '/locations/' + site!.id;
  salonName = site!.name;
  const online = await json<{ version: number }>(
    await api.patch(location, {
      headers: owner,
      data: {
        version: site!.version,
        onlineBookingEnabled: true,
        bookingTerms: 'FS booking terms',
        privacyPolicy: 'FS privacy policy',
      },
    }),
  );
  onlineVersion = online.version;
  const staff = await json<{ id: string; userId: string | null; serviceIds: string[] }[]>(
    await api.get(location + '/staff', { headers: owner }),
  );
  const linked = staff.find((member) => member.userId !== null)!;
  staffId = linked.id;
  serviceId = linked.serviceIds[0]!;
  app = await serveApp('mobile-client');
});
test.afterAll(async () => {
  app?.server.close();
  try {
    // Later catalogue tests count all bookable salons in the shared E2E database.
    if (onlineVersion !== undefined) {
      await expect(
        await api.patch(location, {
          headers: owner,
          data: { version: onlineVersion, onlineBookingEnabled: false },
        }),
      ).toBeOK();
    }
  } finally {
    await api?.dispose();
  }
});

async function signIn(page: Page, email: string, locale: (typeof auditLocales)[number]) {
  await expect(await api.post('/v1/client/auth/code', { data: { email, locale: 'pl' } })).toBeOK();
  const mail = await waitForEmail(email, /Kod logowania do Twoich wizyt/);
  const code = /\b(\d{6})\b/.exec(mail.text)![1];
  const { token } = await json<{ token: string }>(
    await api.post('/v1/client/auth/verify', {
      data: { email, code, clientType: 'mobile', locale },
    }),
  );
  await page.addInitScript((value) => localStorage.setItem('beauty.client.session', value), token);
}

async function checkRenderedCopy(scope: Locator) {
  // Include accessibility names: a missing translation may leave an otherwise visible button blank.
  const snapshot = await scope.ariaSnapshot();
  expect(snapshot).not.toMatch(
    /\b(?:visits?|visitProducts)\.[a-zA-Z]|\{\w+\}|\b(?:undefined|null)\b/,
  );
  await expect(scope.getByRole('button', { name: '', exact: true })).toHaveCount(0);
  await expect(scope.getByRole('heading', { name: '', exact: true })).toHaveCount(0);
}

async function makeProduct(name: string) {
  return json<{ id: string; name: string }>(
    await api.post(location + '/products', {
      headers: owner,
      data: { name, priceGrosze: 2900, stockQuantity: 1, inSalonShop: true },
    }),
  );
}

for (const [index, locale] of auditLocales.entries()) {
  test.describe(locale, () => {
    test.use({ locale, viewport: { width: 320, height: 844 }, isMobile: true });
    test('client sees the products after rescheduling, collection, expiry and cancellation', async ({
      page,
    }) => {
      const t = DICTIONARIES[locale];
      const labels = t.visitProducts;
      const email = 'fs-' + randomUUID() + '@test.pl';
      const customer = { name: 'Anna FS', phone: '+4860020450' + index, email };
      const day = new Date();
      day.setUTCDate(day.getUTCDate() + 3 + index);
      day.setUTCHours(9, 0, 0, 0);
      const book = (start: Date) =>
        api
          .post(location + '/appointments', {
            headers: owner,
            data: {
              serviceId,
              staffId,
              customer,
              start: start.toISOString(),
              allowOutsideHours: true,
            },
          })
          .then(json<Visit>);
      const [visit, oil, wax] = await Promise.all([
        book(day),
        makeProduct('FS ' + locale + ' oil'),
        makeProduct('FS ' + locale + ' wax'),
      ]);
      const base = location + '/appointments/' + visit.id;
      const reservations = (path: string) =>
        api
          .get(path + '/reservations', { headers: specialist })
          .then(json<{ reservations: Reservation[] }>);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const card = page.getByRole('region', { name: labels.title, exact: true });
      const used = page.getByRole('region', { name: labels.usedTitle, exact: true });

      async function open(item: Visit, status: 'confirmed' | 'completed' | 'cancelled') {
        await page.goto(app.url);
        await openClientTab(page, 'visits');
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await expect(
          page.getByRole('heading', { name: t.visits.title, exact: true }),
        ).toBeVisible();
        if (status !== 'confirmed')
          await page.getByRole('tab', { name: visitCopy[locale].pastTab, exact: true }).click();
        const entry = button(item.time + ' ' + item.service.name + ', ' + salonName);
        await expect(entry).toBeVisible();
        if (status === 'confirmed')
          await expect(entry).not.toContainText(t.visits.status.confirmed);
        else await expect(entry).toContainText(t.visits.status[status]);
        await checkRenderedCopy(page.locator('body'));
        await entry.click();
        if (status === 'confirmed') {
          await expect(
            page.getByRole('heading', {
              name: item.time + ' · ' + formatDay(item.date, locale),
              exact: true,
            }),
          ).toBeVisible();
          await expect(page.getByText(t.visits.status.confirmed, { exact: true })).toHaveCount(0);
        } else {
          await expect(
            page.getByRole('heading', { name: item.service.name, exact: true }),
          ).toBeVisible();
          await expect(page.getByText(t.visits.status[status], { exact: true })).toBeVisible();
        }
      }

      for (const [key, label] of Object.entries(labels)) {
        expect(label.trim(), locale + '.visitProducts.' + key).not.toBe('');
        expect(label.trim()).not.toBe(key);
        expect(label).not.toMatch(/^(?:[a-zA-Z]+\.)+[a-zA-Z]+$/);
      }

      await signIn(page, email, locale);
      await open(visit, 'confirmed');
      await button(labels.add).click();
      async function addOne(name: string) {
        const plus = button(labels.reserve + ': ' + name);
        await plus.click();
        await expect(plus.locator('..').getByText('1', { exact: true })).toBeVisible();
      }
      for (const product of [oil, wax]) await addOne(product.name);
      await button(visitProductsWords[locale].done).click();
      for (const product of [oil, wax])
        await expect(button(labels.giveBack + ': ' + product.name)).toBeVisible();
      const original = (await reservations(base)).reservations;
      expect(original.map((r) => r.quantity)).toEqual([1, 1]);
      expect(original.map((r) => r.productId).sort()).toEqual([oil.id, wax.id].sort());
      day.setUTCHours(13);
      const moved = await json<Visit>(
        await api.post(base + '/reschedule', {
          headers: owner,
          data: { version: visit.version, start: day.toISOString(), allowOutsideHours: true },
        }),
      );
      expect(moved.time).not.toBe(visit.time);
      await open(moved, 'confirmed');
      for (const product of [oil, wax])
        await expect(card.getByText(product.name, { exact: true })).toBeVisible();
      await expect(card.getByText(labels.statusReserved, { exact: true })).toHaveCount(2);
      await checkRenderedCopy(card);
      expect((await reservations(base)).reservations.map((r) => r.id).sort()).toEqual(
        original.map((r) => r.id).sort(),
      );

      // Move only this fixture's times into the past so the real attendance and sale APIs can run.
      fixtureSql(
        "UPDATE appointment SET start_at=start_at-interval '10 days', end_at=end_at-interval '10 days', blocked_until=blocked_until-interval '10 days' WHERE id=:'id'",
        visit.id,
      );
      const completed = await json<Visit>(
        await api.post(base + '/status', {
          headers: owner,
          data: { version: moved.version, status: 'completed' },
        }),
      );
      await expect(
        await api.put(base + '/used-products/' + wax.id, {
          headers: specialist,
          data: { used: true },
        }),
      ).toBeOK();
      const oilRow = original.find((r) => r.productId === oil.id)!;
      await expect(
        await api.post(base + '/reservations/' + oilRow.id + '/hand-over', { headers: owner }),
      ).toBeOK();
      await open(completed, 'completed');
      const row = (name: string) => card.getByText(name, { exact: true }).locator('..');
      await expect(row(oil.name)).toContainText(labels.statusHanded);
      const waiting = row(wax.name);
      await expect(waiting).toBeVisible();
      await expect(waiting).not.toContainText(labels.statusHanded);
      await expect(waiting).not.toContainText(labels.statusExpired);
      fixtureSql(
        "UPDATE product_reservation SET status='expired' WHERE id=:'id' AND status='reserved'",
        original.find((r) => r.productId === wax.id)!.id,
      );

      await open(completed, 'completed');
      await expect(used.getByText(labels.noNext, { exact: true })).toBeVisible();
      await expect(
        used.getByRole('button', { name: labels.saveForNext + ': ' + wax.name, exact: true }),
      ).toBeEnabled();
      day.setUTCHours(15);
      const next = await book(day);
      await open(completed, 'completed');
      await expect(row(wax.name)).toContainText(labels.statusExpired);
      await expect(row(oil.name)).toContainText(labels.statusHanded);
      const save = used.getByRole('button', {
        name: labels.saveForNext + ': ' + wax.name,
        exact: true,
      });
      await save.click();
      await expect(used.getByRole('status')).toContainText(
        fill(labels.savedForNext, { when: next.time + ' · ' + formatDay(next.date, locale) }),
      );
      await checkRenderedCopy(used);
      await checkRenderedCopy(card);
      await open(next, 'confirmed');
      await expect(row(wax.name)).toContainText(labels.statusReserved);
      await expect(card.getByText(oil.name, { exact: true })).toHaveCount(0);
      expect(
        (await reservations(location + '/appointments/' + next.id)).reservations,
      ).toMatchObject([{ productId: wax.id, quantity: 1, status: 'reserved' }]);

      await button(t.visit.cancel).click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: t.visit.cancelYes, exact: true })
        .click();
      await expect(page.getByText(t.visit.cancelled, { exact: true })).toBeVisible();
      await open(next, 'cancelled');
      const transfer = page.getByRole('region', { name: labels.moveTitle, exact: true });
      // A released reservation may disappear; a retained choice must be explicitly transferable.
      await expect(transfer.or(button(t.visit.bookAgain))).toBeVisible();
      if (await transfer.isVisible()) {
        await expect(transfer.getByText(wax.name, { exact: true })).toBeVisible();
        await expect(
          transfer.getByRole('button', { name: labels.moveBook, exact: true }),
        ).toBeVisible();
        await checkRenderedCopy(transfer);
      } else {
        await expect(page.getByText(wax.name, { exact: true })).toHaveCount(0);
      }

      // The cancelled visit can offer rebooking, but must release the last piece for a new visit.
      day.setUTCHours(16);
      await open(await book(day), 'confirmed');
      await button(labels.add).click();
      const removeWax = button(labels.giveBack + ': ' + wax.name);
      await expect(removeWax).toHaveCount(0);
      await addOne(wax.name);
      await button(visitProductsWords[locale].done).click();
      await expect(removeWax).toBeVisible();
    });
  });
}
