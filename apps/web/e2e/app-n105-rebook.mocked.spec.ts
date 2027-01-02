import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { visitProductsWords } from '../../mobile-client/src/screens/visitProductsWords';
import { mockBookingAccount } from './booking-account';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ isMobile: true });

async function mockRebooking(page: Page, locale: 'pl' | 'de') {
  const wishQuestions = { note: true, mood: true, drinks: [] };
  const { path, slot, service, staff } = await mockBookingSteps(page, '11:00', wishQuestions, true);
  await mockBookingAccount(page, locale);
  const later = { ...slot, time: '13:00', start: slot.date + 'T13:00:00+01:00' };
  const salon = {
    slug: 'studio-nz',
    name: 'Studio NZ',
    city: 'Warszawa',
    addressLine: 'Rynek 1',
  };
  const base = '**/v1/public/locations/' + salon.slug;
  const appointments = '**/v1/client/appointments';
  const card = appointments + '/first';
  const product = {
    id: 'wax',
    name: 'Wosk',
    priceGrosze: 2000,
    available: true,
    brand: null,
    photoId: null,
  };
  const order = { productId: product.id, quantity: 1 };
  const wishes = { mood: 'quiet', note: 'Krótko po bokach' };
  const png = Buffer.from(
    await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]!),
    'base64',
  );
  const photo = { id: 'example', url: '/v1/public/photos/example' };
  let cancelled = false;
  let reserved = false;
  let uploaded = false;
  const events: string[] = [];
  const visits: object[] = [];
  await page.route(base + '/availability?*', (r) =>
    r.fulfill({ json: { slots: [cancelled ? later : slot] } }),
  );
  await page.route(base + '/products', (r) =>
    r.fulfill({
      json: {
        currency: 'PLN',
        fulfillment: ['pickup_at_salon'],
        products: cancelled ? [product] : [],
      },
    }),
  );
  await page.route(base + '/holds', (r) => {
    const current = cancelled ? later : slot;
    expect(r.request().method()).toBe('POST');
    const id = cancelled ? 'second' : 'first';
    expect(r.request().postDataJSON()).toMatchObject({
      serviceId: service.id,
      staffId: staff.id,
      start: current.start,
    });
    events.push('hold ' + id);
    return r.fulfill({
      json: {
        ...current,
        holdId: id,
        holdToken: id + '-token',
        expiresAt: slot.date + 'T07:10:00Z',
        staffName: staff.displayName,
        serviceName: service.name,
        currency: 'PLN',
        priceGrosze: service.priceGrosze,
        listPriceGrosze: null,
      },
    });
  });
  await page.route('**/v1/public/photos/example', (r) =>
    r.fulfill({ body: png, contentType: 'image/png' }),
  );
  await page.route('**/v1/public/holds/*/photos', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: { items: [] } });
    expect(r.request().url()).toContain('/holds/first/photos');
    expect(r.request().headers()['x-hold-token']).toBe('first-token');
    expect(r.request().postDataBuffer()?.length).toBeGreaterThan(0);
    expect(r.request().method()).toBe('POST');
    uploaded = true;
    events.push('photo');
    return r.fulfill({ json: photo });
  });
  await page.route('**/v1/client/holds/*/confirm', (r) => {
    expect(r.request().method()).toBe('POST');
    const id = cancelled ? 'second' : 'first';
    expect(r.request().headers().authorization).toBe('Bearer booking-test');
    expect(r.request().url()).toContain('/holds/' + id + '/confirm');
    const body = r.request().postDataJSON();
    expect(body).toMatchObject({
      holdToken: id + '-token',
      name: 'Anna Nowak',
      phone: '+48600100200',
    });
    if (!cancelled) expect(body.wishes).toMatchObject(wishes);
    const appointment = {
      ...(cancelled ? later : slot),
      id,
      salon,
      service,
      staff,
      status: 'confirmed',
      currency: 'PLN',
      timezone: 'Europe/Warsaw',
      end: slot.date + (cancelled ? 'T13:30' : 'T11:30') + ':00+01:00',
      canChange: true,
      wishQuestions,
      wishes: body.wishes,
      coupons: [],
      discountGrosze: 0,
      bookAgain: { slug: salon.slug, serviceId: service.id, staffId: staff.id },
    };
    visits.push(appointment);
    events.push('confirm ' + id);
    return r.fulfill({ json: { appointment, manageToken: id + '-manage' } });
  });
  await page.route(appointments + '?scope=upcoming', (r) =>
    r.fulfill({ json: { items: visits.slice(cancelled ? 1 : 0) } }),
  );
  await page.route(card, (r) => r.fulfill({ json: visits[0] }));
  await page.route(card + '/photos', (r) =>
    r.fulfill({ json: { items: uploaded ? [photo] : [] } }),
  );
  await page.route(card + '/coupons', (r) => r.fulfill({ json: { available: [], applied: [] } }));
  const products = (hasProduct: boolean, canChange: boolean) => ({
    currency: 'PLN',
    canChange,
    available: [product],
    reservations: hasProduct
      ? [
          {
            ...order,
            id: 'reservation',
            status: 'reserved',
            name: product.name,
            unitPriceGrosze: 2000,
            totalGrosze: 2000,
            photoId: null,
            createdAt: slot.date + 'T07:00:00Z',
          },
        ]
      : [],
    totalGrosze: hasProduct ? 2000 : 0,
  });
  await page.route(appointments + '/second/products', (r) =>
    r.fulfill({ json: products(events.includes('reserve second'), true) }),
  );
  await page.route(card + '/products', (r) => {
    if (r.request().method() === 'POST') {
      expect(r.request().postDataJSON()).toEqual(order);
      reserved = true;
      events.push('reserve first');
    }
    return r.fulfill({ json: products(reserved, !cancelled) });
  });
  await page.route(card + '/cancel', (r) => {
    expect(r.request().method()).toBe('POST');
    cancelled = true;
    events.push('cancel first');
    return r.fulfill({ json: { ...visits[0], status: 'cancelled', canChange: false } });
  });
  await page.route('**/v1/public/appointments/second-manage/products', (r) => {
    expect(r.request().postDataJSON()).toEqual(order);
    expect(r.request().method()).toBe('POST');
    events.push('reserve second');
    return r.fulfill({ json: products(true, true) });
  });
  return { path, slot, later, events, wishes, png, product };
}

for (const locale of ['pl', 'de'] as const)
  for (const width of [320, 390])
    for (const colorScheme of ['light', 'dark'] as const)
      test(`N105 account booking and rebooking ${locale} ${width} ${colorScheme}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.emulateMedia({ colorScheme });
        const t = DICTIONARIES[locale];
        const w = t.wishStep;
        const p = t.visitProducts;
        const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
        const tap = async (name: string | RegExp) => {
          const target = button(name);
          await expect(target).toBeVisible();
          const box = (await target.boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(-1);
          expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
          await target.click();
        };
        const { path, slot, later, events, wishes, png, product } = await mockRebooking(
          page,
          locale,
        );
        const contact = async () => {
          await page.getByLabel(t.book.name, { exact: true }).fill('Anna Nowak');
          await page.getByLabel(t.book.phone, { exact: true }).fill('600100200');
          await tap(t.book.next);
        };
        const done = page.getByRole('heading', { name: t.book.doneTitle });
        await page.goto(app.url + path.replace('/pl/', `/${locale}/`));
        await tap(/^Ola,/);
        await tap(slot.time);
        await contact();
        // The wishes are a row of the summary, not a step before it.
        await page.getByTestId('summary-wishes').click();
        await page.getByLabel(w.noteQ, { exact: true }).fill(wishes.note);
        await tap(w.photosQ);
        const chooser = page.waitForEvent('filechooser');
        await tap(w.photosAdd);
        await (await chooser).setFiles({ name: 'example.png', mimeType: 'image/png', buffer: png });
        await expect(page.getByRole('region', { name: w.photosQ }).getByRole('img')).toBeVisible();
        await tap(w.bookingMood.quiet);
        await tap(t.book.next);
        await tap(t.book.reserve);
        await expect(done).toBeVisible();
        await tap(t.book.toVisits);
        await tap(/Strzyżenie, Studio NZ/);
        await tap(p.add);
        await tap(p.reserve + ': ' + product.name);
        await expect(
          page.getByTestId('visit-product-picker').getByText('1', { exact: true }),
        ).toBeVisible();
        await tap(visitProductsWords[locale].done);
        await tap(t.visit.cancel);
        await tap(t.visit.cancelYes);
        await expect(page.getByRole('status').filter({ hasText: t.visit.cancelled })).toBeVisible();
        await expect(page.getByRole('region', { name: p.moveTitle })).toContainText(product.name);
        await tap(p.moveBook);
        await tap(later.time);
        await contact();
        await tap(t.book.reserve);
        await expect(done).toBeVisible();
        await expect(page.getByTestId('booked-products')).toContainText(product.name);
        expect(events).toEqual([
          'hold first',
          'photo',
          'confirm first',
          'reserve first',
          'cancel first',
          'hold second',
          'confirm second',
          'reserve second',
        ]);
        await tap(t.book.toVisits);
        await expect(button(/13:00 Strzyżenie, Studio NZ/)).toBeVisible();
        await expect(button(/11:00 Strzyżenie, Studio NZ/)).toHaveCount(0);
      });
