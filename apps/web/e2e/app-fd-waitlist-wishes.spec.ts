import { windowControls } from './waitlist-window-controls';
import { expect, test, type Page } from '@playwright/test';
import { formatDay } from '../../mobile-client/src/format';
import { pl } from '../../mobile-client/src/locales/pl';
import { enlargeText, expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const serviceId = '00000000-0000-4000-8000-000000000001';
const service = {
  id: serviceId,
  name: 'Strzyżenie',
  wishPhotos: true,
  durationMinutes: 30,
  priceGrosze: 7000,
  priceFromGrosze: 7000,
  priceToGrosze: 7000,
};
const staff = { id: 'ola', displayName: 'Ola', serviceIds: [serviceId], languages: [], prices: [] };
const salon = {
  name: 'Studio',
  slug: 'studio',
  currency: 'PLN',
  timezone: 'Europe/Warsaw',
  services: [service],
  staff: [staff],
  wishQuestions: { mood: true, drinks: [], note: true },
};
const base = '**/v1/public/locations/studio';
const list = '**/v1/client/waitlist';
const slot = {
  start: '2026-12-01T09:00:00Z',
  date: '2026-12-01',
  time: '10:00',
  staffIds: [staff.id],
};

function reply(page: Page, path: string, json: unknown) {
  return page.route(path, (r) => r.fulfill({ json }));
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-30T10:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'e2e-client'));
  await reply(page, '**/v1/client/me/contact', { name: null, phone: null });
  await reply(page, '**/v1/client/me', { email: 'anna@example.com', locale: 'pl' });
  await reply(page, '**/v1/client/appointments?scope=*', { items: [] });
  await reply(page, list, { items: [] });
  await reply(page, base, salon);
  await reply(page, base + '/availability?*', { slots: [slot] });
});

test('retrying an existing waitlist date reads its saved preference without posting twice', async ({
  page,
}) => {
  const w = pl.waitlist;
  let writes = 0;
  let date = '';
  await page.route(list + '/locations/studio', (r) => {
    writes++;
    date = r.request().postDataJSON().date;
    return r.fulfill({ json: { alreadyWaiting: true } });
  });
  await page.goto(app.url + '/pl/b/studio?service=' + serviceId);
  await page.getByRole('button', { name: w.open }).click();
  const panel = page.getByRole('region', { name: w.title });
  await enlargeText(panel.getByRole('heading'));
  await panel.getByRole('textbox', { name: pl.book.name }).fill('Anna');
  const hours = windowControls(panel);
  await hours.toggle.check();
  await hours.pick('to', '12:00');

  const day = panel.getByRole('button', { name: new RegExp('^' + w.wait) }).first();
  await day.click();
  await expect(hours.to).toHaveAttribute('aria-invalid', 'true');
  await expectFits(hours.to.locator('..').getByRole('alert'));
  expect(writes).toBe(0);
  await hours.pick('to', '12:30');
  let reads = 0;
  await page.route(list, (r) => {
    if (++reads === 1) return r.abort('connectionreset');
    return r.fulfill({
      json: {
        items: [{ salon, serviceId, staffId: null, date, status: 'waiting', autoBook: false }],
      },
    });
  });
  await day.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect(panel.getByRole('alert')).toHaveText(pl.error.network);
  await expect(hours.toggle).toBeChecked();
  await expect(hours.to).toContainText('12:30');
  await panel.getByRole('button', { name: pl.retry }).click();
  await expect(day).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByRole('status')).toHaveText(
    w.joined.replace('{day}', formatDay(date, 'pl')),
  );
  expect(writes).toBe(1);
  expect(reads).toBe(2);
});

test('keeps confirmed days and retries the chosen day after a double press without automatic booking', async ({
  page,
}) => {
  const writes: { date: string; autoBook?: boolean }[] = [];
  await page.route(list + '/locations/studio', (r) => {
    writes.push(r.request().postDataJSON());
    return writes.length === 2
      ? r.abort('connectionreset')
      : r.fulfill({ json: { alreadyWaiting: false } });
  });
  await page.goto(app.url + '/pl/b/studio?service=' + serviceId);
  await page.getByRole('button', { name: pl.waitlist.open }).click();
  const panel = page.getByRole('region', { name: pl.waitlist.title });
  await panel.getByRole('textbox', { name: pl.book.name }).fill('Anna');
  const days = panel.getByRole('button', { name: new RegExp('^' + pl.waitlist.wait) });
  await days.first().click();
  await expect(days.first()).toHaveAttribute('aria-pressed', 'true');
  await days.nth(1).evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect(panel.getByRole('alert')).toHaveText(pl.error.network);
  await expect(days.first()).toHaveAttribute('aria-pressed', 'true');
  await panel.getByRole('button', { name: pl.retry }).click();
  await expect(days.nth(1)).toHaveAttribute('aria-pressed', 'true');
  expect(writes).toHaveLength(3);
  expect(writes[1]).toEqual(writes[2]);
  expect(writes[0]!.date).not.toBe(writes[1]!.date);
  for (const key of ['windowFrom', 'windowTo', 'autoBook', 'phone']) {
    expect(writes[1]).not.toHaveProperty(key);
  }
});

test('checks the photo size locally and aborts the current upload on leaving', async ({ page }) => {
  const w = pl.wishStep;
  await reply(page, base + '/holds', {
    ...slot,
    holdId: 'held',
    holdToken: 'example',
    serviceName: service.name,
    staffName: staff.displayName,
    priceGrosze: 7000,
    currency: 'PLN',
    expiresAt: '2026-11-30T10:10:00Z',
  });
  const endpoint = '**/v1/public/holds/held/photos';
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let posts = 0;
  await page.route(endpoint, async (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: { items: [] } });
    posts++;
    await pending;
    return r.fulfill({ json: { id: 'saved', url: '/photo' } });
  });
  await page.goto(app.url + '/pl/b/studio?service=' + serviceId);
  await page.evaluate(() => {
    const fetch = window.fetch;
    window.fetch = function (input, init) {
      if (init?.method === 'POST' && String(input).endsWith('/holds/held/photos')) {
        init.signal?.addEventListener('abort', () => {
          document.documentElement.dataset.uploadAborted = 'yes';
        });
      }
      return fetch.call(this, input as RequestInfo, init);
    };
  });
  await page.getByRole('button', { name: slot.time, exact: true }).click();
  await page.getByLabel(pl.book.name, { exact: true }).fill('Anna Nowak');
  await page.getByLabel(pl.book.phone, { exact: true }).fill('600100200');
  await page.getByRole('button', { name: pl.book.next, exact: true }).click();
  await page.getByTestId('summary-wishes').click();
  await page.getByRole('button', { name: w.photosQ }).click();
  const photos = page.getByRole('region', { name: w.photosQ });
  await enlargeText(photos.getByRole('heading'));
  const add = photos.getByRole('button', { name: w.photosAdd });
  await expectFits(add);
  const png = Buffer.from(
    await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]!),
    'base64',
  );
  async function pick(files: Buffer[]) {
    const chooser = page.waitForEvent('filechooser');
    await add.click();
    await (
      await chooser
    ).setFiles(files.map((buffer, i) => ({ name: i + '.png', mimeType: 'image/png', buffer })));
  }
  const limit = 3 * 1024 * 1024;
  await pick([Buffer.concat([png, Buffer.alloc(limit + 1 - png.length)])]);
  await expect(photos.getByRole('alert')).toContainText(w.photosTooLarge);
  await expectFits(photos.getByRole('alert'));
  expect(posts).toBe(0);
  try {
    await pick([Buffer.concat([png, Buffer.alloc(limit - png.length)]), png]);
    await expect.poll(() => posts).toBe(1);
    await page.getByRole('button', { name: pl.book.back, exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-upload-aborted', 'yes');
    await expect(photos).toHaveCount(0);
  } finally {
    release();
  }
  expect(posts).toBe(1);
});
