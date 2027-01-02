import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { buyWords } from '../../mobile-client/src/screens/voucher/buyWords';
import type {
  ClientAppointment,
  ClientVoucherOrder,
  ClientVoucher,
} from '../../mobile-client/src/api';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { orderWords } from '../../mobile-client/src/screens/orderWords';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { mockBookingAccount } from './booking-account';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const path = '**/v1/client/appointments/p369p';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 740 }, isMobile: true });
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

// Metro removes the iOS/Android effects from the web export. Load the same push.ts
// in its module slot, using the preview's React and a phone with permission revoked.
async function mockPhone(page: Page) {
  const ts = await import('typescript');
  const source = readFileSync('../mobile-client/src/push.ts', 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  await page.addInitScript(() => {
    const calls: string[] = [];
    Object.assign(window, {
      calls,
      notifications: {
        setNotificationHandler() {},
        getLastNotificationResponse: () => null,
        clearLastNotificationResponse: () => calls.push('clear'),
        addNotificationResponseReceivedListener(listener: (response: unknown) => void) {
          const tap = (event: Event) => listener((event as CustomEvent).detail);
          window.addEventListener('notification', tap);
          return { remove: () => window.removeEventListener('notification', tap) };
        },
        async getPermissionsAsync() {
          calls.push('denied');
          return { granted: false, canAskAgain: false };
        },
        async requestPermissionsAsync() {
          calls.push('prompt');
        },
        async getExpoPushTokenAsync() {
          calls.push('token');
          return { data: 'unexpected' };
        },
      },
    });
  });
  await page.route('**/_expo/static/js/web/index-*.js', async (route) => {
    const response = await route.fetch();
    const bundle = await response.text();
    // Keep Metro's module ID and dependency map. React is the first import in push.ts.
    const factory = /^__d\(function\([^)]*\)\{.*\.useClientPush=function\(.*\}(?=,\d+,)/m;
    if (bundle.includes('.useClientPush') && !factory.test(bundle))
      throw new Error('Cannot locate the push module in the Metro web export');
    const body = bundle.replace(
      factory,
      () => `__d(function(global,load,i,a,module,exports,deps){
      const modules = {
        react: load(deps[0]),
        'react-native': {Platform:{OS:'ios'},Alert:{alert:()=>window.calls.push('alert')}},
        'expo-notifications':window.notifications,
        'expo-secure-store':{},
        './i18n':{DICTIONARIES:{pl:{visits:${JSON.stringify(t.visits)}}}}
      };
      const require = name => modules[name];
      ${outputText}
    }`,
    );
    await route.fulfill({ response, body });
  });
}

test.beforeEach(async ({ page }) => {
  await mockPhone(page);
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await mockBookingAccount(page);
  for (const endpoint of ['waitlist', 'loyalty', 'favorites', 'appointments/p369p/photos'])
    await page.route('**/v1/client/' + endpoint, (r) => r.fulfill({ json: { items: [] } }));
  await page.route(path + '/products', (r) =>
    r.fulfill({
      json: { currency: 'PLN', canChange: false, reservations: [], totalGrosze: 0, available: [] },
    }),
  );
  await page.clock.setFixedTime(new Date('2027-01-02T08:00:00Z'));
  await page.goto(app.url);
  await expect.poll(() => phoneCalls(page)).toEqual(['denied']);
  await openClientTab(page, 'profile');
  await enlargeText(page.getByRole('heading', { name: t.visits.profile, exact: true }));
});

test.afterEach(async ({ page }) => {
  expect((await phoneCalls(page)).filter((call) => call !== 'clear')).toEqual(['denied']);
});

function phoneCalls(page: Page) {
  return page.evaluate(() => (window as Window & typeof globalThis & { calls: string[] }).calls);
}

async function tapTwice(page: Page, type: 'client_reminder' | 'visit_summary' | 'voucher_paid') {
  const before = await phoneCalls(page);
  await page.evaluate((type) => {
    const data = type === 'voucher_paid' ? { type } : { type, appointmentId: 'p369p' };
    const request = { identifier: 'notice', content: { data } };
    for (let i = 0; i < 2; i++)
      window.dispatchEvent(
        new CustomEvent('notification', { detail: { notification: { request } } }),
      );
  }, type);
  expect(await phoneCalls(page)).toEqual([...before, 'clear', 'clear']);
}

function visit(past: boolean): ClientAppointment {
  const date = past ? '2027-01-01' : '2027-01-03';
  return {
    id: 'p369p',
    date,
    time: '10:00',
    start: date + 'T09:00:00Z',
    end: date + 'T09:30:00Z',
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    status: past ? 'completed' : 'confirmed',
    discountGrosze: 0,
    service: { id: 'cut', name: 'Strzyżenie P369', durationMinutes: 30, priceGrosze: 7000 },
    staff: { id: 'ola', displayName: 'Ola' },
    salon: {
      slug: 'studio',
      name: 'Studio P369',
      city: 'Warszawa',
      addressLine: 'Prosta 5',
      postalCode: '00-001',
      state: null,
      phone: null,
    },
    changeableUntil: date + 'T08:00:00Z',
    canChange: false,
    awaitingApproval: false,
    wishes: { mood: null, drink: null, note: null },
    wishQuestions: { mood: false, drinks: [], note: false },
    canChangeWishes: false,
    bookAgain: null,
    coupons: [],
    canRate: past,
  };
}

test('reminder survives a disconnect and 500, then returns to visits', async ({ page }) => {
  let reads = 0;
  await page.route(path, (r) => {
    if (++reads === 1) return r.abort('internetdisconnected');
    if (reads === 2) return r.fulfill({ status: 500, json: {} });
    return r.fulfill({ json: visit(false) });
  });
  await tapTwice(page, 'client_reminder');
  for (const message of [t.error.network, t.error.generic]) {
    await expect(page.getByRole('alert')).toHaveText(message);
    await expectFits(button(page, t.retry));
    await button(page, t.retry).click();
  }
  await expectFits(page.getByText(visit(false).service.name));
  await button(page, t.visit.back).click();
  await expectFits(page.getByText(t.visits.emptyUpcoming, { exact: true }));
  // A replay of the same notification after leaving must not reopen the visit.
  const beforeReplay = reads;
  await tapTwice(page, 'client_reminder');
  await openClientTab(page, 'profile');
  await expect(button(page, t.discovery.settings)).toBeVisible();
  expect(reads).toBe(beforeReplay);
});

test('expired reminder retry clears the session and requests sign-in', async ({ page }) => {
  await page.route(path, (r) => r.fulfill({ status: 401, json: {} }));
  await page.route(path, (r) => r.abort('internetdisconnected'), { times: 1 });
  await tapTwice(page, 'client_reminder');
  await expect(page.getByRole('alert')).toHaveText(t.error.network);
  await button(page, t.retry).click();
  await expectFits(page.getByRole('textbox', { name: t.signIn.email, exact: true }));
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('beauty.client.session')))
    .toBeNull();
});

test('visit summary opens the review and keeps the draft after offline retry conflicts', async ({
  page,
}) => {
  await page.route(path, (r) => r.fulfill({ json: visit(true) }));
  const writes: unknown[] = [];
  await page.route(path + '/review', (r) => {
    if (r.request().method() === 'GET')
      return r.fulfill({ json: { canReview: true, review: null } });
    writes.push(r.request().postDataJSON());
    return writes.length === 1
      ? r.abort('internetdisconnected')
      : r.fulfill({
          status: 409,
          json: { error: { code: 'REVIEW_NOT_POSSIBLE', message: 'Reviews disabled' } },
        });
  });
  await tapTwice(page, 'visit_summary');
  const review = page.getByRole('region', { name: t.review.title, exact: true });
  await review.getByRole('radio').last().click();
  const field = review.getByRole('textbox', { name: t.review.text });
  await field.fill('Polecam studio');
  await button(page, t.review.send).click();
  await expect(review.getByRole('alert')).toHaveText(t.error.network);
  const retry = review.getByRole('button', { name: t.retry, exact: true });
  await expectFits(retry);
  await retry.click();
  await expect(review.getByRole('alert')).toHaveText(t.review.notPossible);
  await expect(field).toHaveValue('Polecam studio');
  expect(writes[0]).toMatchObject({ rating: 5, text: 'Polecam studio' });
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual(writes[0]);
});

test('with notifications denied, a client can return from a reminder and open a pickup order', async ({
  page,
}) => {
  await page.route(path, (r) => r.fulfill({ json: visit(false) }));
  const order = {
    id: '7f4a91c2-0000-4000-8000-000000000001',
    salonName: 'Studio P369',
    status: 'accepted',
    currency: 'PLN',
    carrier: null,
    trackingNumber: null,
    pickupTimezone: 'Europe/Warsaw',
    createdAt: '2027-01-01T10:00:00Z',
    pickupAt: '2027-01-02T15:00:00Z',
    totalGrosze: 9000,
    items: [{ productId: 'paste', name: 'Pasta P369', quantity: 1, unitPriceGrosze: 9000 }],
  };
  let reads = 0;
  await page.route('**/v1/client/shop/orders', (r) => {
    if (++reads === 1) return r.abort('internetdisconnected');
    if (reads === 2) return r.fulfill({ status: 500, json: {} });
    return r.fulfill({ json: { orders: [order] } });
  });
  await tapTwice(page, 'client_reminder');
  await expect(page.getByText(visit(false).service.name)).toBeVisible();
  await button(page, t.visit.back).click();
  await page.getByRole('tab', { name: visitCopy.pl.ordersTab, exact: true }).click();
  for (const message of [t.error.network, t.error.generic]) {
    await expect(page.getByRole('alert')).toHaveText(message);
    await button(page, t.retry).click();
  }
  const row = page.getByRole('button', { name: new RegExp('^' + orderWords.pl.collect) });
  await expect(row).toContainText('7F4A91C2');
  await row.click();
  await expectFits(page.getByText('Pasta P369 × 1', { exact: true }));
});

// A payment notification names no order. The wallet can still show the old
// waiting row until the next status check on the order screen.
test('voucher payment opens the wallet and the selected order catches up after retry', async ({
  page,
}) => {
  const order: ClientVoucherOrder = {
    id: 'gift-order',
    salonName: 'Studio P369',
    number: 3691,
    amountGrosze: 20000,
    currency: 'PLN',
    gift: null,
    status: 'waiting',
    createdDate: '2027-01-01',
    expiresDate: '2027-01-10',
  };
  const paid: ClientVoucher = {
    id: 'gift',
    orderId: order.id,
    salonName: order.salonName,
    amountGrosze: order.amountGrosze,
    currency: order.currency,
    code: 'JQXVKCDZ',
    balanceGrosze: 20000,
    validUntil: '2028-01-02',
    status: 'active',
    soldDate: '2027-01-02',
    gift: null,
    canGive: false,
    uses: [],
  };
  let reads = 0;
  await page.route('**/v1/client/gift-vouchers', (r) => {
    if (++reads === 1) return r.abort('internetdisconnected');
    if (reads === 2) return r.fulfill({ status: 500, json: {} });
    if (reads === 3) return r.fulfill({ json: { items: [], orders: [order] } });
    return r.fulfill({ json: { items: [paid], orders: [] } });
  });
  await tapTwice(page, 'voucher_paid');
  for (const message of [t.error.network, t.error.generic]) {
    await expect(page.getByRole('alert')).toHaveText(message);
    await button(page, t.visits.refresh).click();
  }
  await page.getByRole('button', { name: /3 6 9 1/ }).click();
  await expectFits(page.getByLabel('3 6 9 1', { exact: true }));
  const ready = page.getByRole('heading', { name: buyWords.pl.ready, exact: true });
  await expect(ready).toBeVisible({ timeout: 15000 });
  await expectFits(ready);
});
