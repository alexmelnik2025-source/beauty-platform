import { expect, test, type Page } from '@playwright/test';
import { formatDay } from '../../mobile-client/src/format';
import { DICTIONARIES, fill, LOCALES } from '../../mobile-client/src/i18n';
import { bookingDoneWords } from '../../mobile-client/src/screens/booking/bookingDoneWords';
import { bookingProductsWords } from '../../mobile-client/src/screens/bookingProductsWords';
import { cartText } from '../../mobile-client/src/shop';
import { enlargeText } from './app-audit-client-fixture';
import { expectAuditTextFits } from './audit-business';
import { bookVisit, product, salonPhone, TOKEN } from './booking-done-fixture';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({
  viewport: { width: 320, height: 844 },
  isMobile: true,
  hasTouch: true,
  locale: 'pl-PL',
});

const card = (page: Page) => page.getByTestId('booked-products');
const when = (page: Page, time: string) => page.getByText(new RegExp('^' + time + ' · '));
const doubleTap = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });

async function expectNoSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
}

test('the old time holds until the new one is confirmed; calendar and share take the new time', async ({
  page,
}) => {
  const { t, button, server, free, changes, opened, shared } = await bookVisit(page, app.url);
  await enlargeText(page.getByRole('heading', { name: t.book.doneTitle }));
  for (const text of ['Zmień termin', 'Anuluj', bookingDoneWords.pl.share, 'Moje wizyty'])
    await expectAuditTextFits(page.getByText(text, { exact: true }));
  await expectNoSideScroll(page);

  await button(t.visit.move).click();
  await button(free.time).click();
  const question = page.getByRole('alertdialog', { name: t.visit.move });
  await expect(question).toContainText(
    fill(t.visit.moveAsk, { day: formatDay(free.date, 'pl'), time: free.time }),
  );
  await expectAuditTextFits(question.getByText(t.visit.moveYes));
  await expect(button(t.visit.addToCalendar)).toHaveCount(0);
  await button(t.visit.moveNo).click();
  await expect(question).toHaveCount(0);
  await expect(when(page, '10:35')).toBeVisible();
  expect(changes()).toEqual([]);

  // The server is still thinking: nothing on the screen says the visit has moved.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  server.answers.push(async (route, apply) => {
    await gate;
    await route.fulfill({ json: apply() });
  });
  await button(free.time).click();
  await doubleTap(page, t.visit.moveYes);
  await expect.poll(() => changes().length).toBe(1);
  await expect(when(page, '10:35')).toBeVisible();
  await expect(button(t.salon.closePhoto)).toBeDisabled();
  release();
  await expect(when(page, free.time)).toBeVisible();
  await expect(page.getByText(t.visit.moved)).toBeVisible();
  await expect(when(page, '10:35')).toHaveCount(0);
  expect(server.moves).toBe(1);
  expect(changes()).toEqual([
    expect.objectContaining({
      path: 'POST /v1/client/appointments/visit/reschedule',
      body: { start: free.start },
      authorization: expect.stringContaining('Bearer '),
    }),
  ]);
  expect(changes()[0]!.key).toBeTruthy();

  await button(t.visit.addToCalendar).click();
  await expect(page.getByText(t.visit.calendarAdded)).toBeVisible();
  expect(await opened()).toEqual([
    expect.stringContaining('/v1/public/appointments/' + TOKEN + '/calendar.ics'),
  ]);
  await button(t.visit.share).click();
  await expect.poll(shared).toEqual([expect.stringContaining(free.time)]);
  expect((await shared())[0]).not.toContain('10:35');
});

test('a time taken meanwhile keeps the visit and offers the times that are free now', async ({
  page,
}) => {
  const { t, button, server, taken, free, changes } = await bookVisit(page, app.url);
  server.answers.push(async (route) => {
    server.slots = [free];
    await route.fulfill({ status: 409, json: { error: { code: 'SLOT_TAKEN' } } });
  });
  await button(t.visit.move).click();
  await button(taken.time).click();
  await button(t.visit.moveYes).click();
  await expect(page.getByRole('alert')).toHaveText(t.visit.slotTaken);
  await expect(button(taken.time)).toHaveCount(0);
  await expect(when(page, '10:35')).toBeVisible();
  await button(free.time).click();
  await button(t.visit.moveYes).click();
  await expect(when(page, free.time)).toBeVisible();
  expect(server.moves).toBe(1);
  expect(changes()[0]!.key).not.toBe(changes()[1]!.key);
});

test('cancelling asks first and ends in a clear state without the actions of a visit', async ({
  page,
}) => {
  const { t, button, server, changes } = await bookVisit(page, app.url, { choose: 1 });
  await expect(card(page)).toBeVisible();
  await enlargeText(page.getByRole('heading', { name: t.book.doneTitle }));
  await button(t.visit.cancel).click();
  const question = page.getByRole('alertdialog', { name: t.visit.cancel });
  await expectAuditTextFits(question.getByText(t.visit.cancelYes));
  await button(t.visit.cancelNo).click();
  await expect(question).toHaveCount(0);
  await expect(page.getByRole('heading', { name: t.book.doneTitle })).toBeVisible();
  expect(changes()).toEqual([]);

  await button(t.visit.cancel).click();
  await doubleTap(page, t.visit.cancelYes);
  const heading = page.getByRole('heading', { name: t.visit.cancelled });
  await expectAuditTextFits(heading);
  await expect(when(page, '10:35')).toHaveCSS('text-decoration-line', 'line-through');
  for (const name of [
    t.visit.move,
    t.visit.cancel,
    t.visit.addToCalendar,
    t.visit.directions,
    t.visit.share,
    bookingDoneWords.pl.change,
  ])
    await expect(button(name)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: t.book.doneTitle })).toHaveCount(0);
  await expect(button(t.book.toVisits)).toBeVisible();
  await expectNoSideScroll(page);
  expect(changes()).toHaveLength(1);
  expect(server.cancels).toBe(1);
});

test('without a session the price still has every discount of the visit', async ({ page }) => {
  const { t, button, server, free, changes } = await bookVisit(page, app.url, { guest: true });
  const line = page.getByText(/^Włosy i broda · Alexandr ·/);
  await expect(line).toHaveText(/ 80\s*zł$/);
  // The salon used the client's tier discount: there is no promo code to explain it.
  server.visit = { ...server.visit, discountGrosze: 800 };
  await button(t.visit.move).click();
  await button(free.time).click();
  await button(t.visit.moveYes).click();
  await expect(when(page, free.time)).toBeVisible();
  expect(changes().at(-1)!.path).toContain('/v1/public/appointments/');
  await expect(line).toHaveText(/ 72\s*zł$/);
});

for (const action of ['move', 'cancel'] as const) {
  test(`${action}: a dropped connection is retried with the same key and changes the visit once`, async ({
    page,
  }) => {
    const { t, button, server, free, changes } = await bookVisit(page, app.url);
    server.answers.push((route) => route.abort('connectionreset'));
    await button(t.visit[action]).click();
    if (action === 'move') await button(free.time).click();
    await button(action === 'move' ? t.visit.moveYes : t.visit.cancelYes).click();
    const question = page.getByRole('alertdialog', { name: t.visit[action] });
    await expect(question.getByRole('alert')).toHaveText(t.error.network);
    await expect(when(page, '10:35')).toBeVisible();
    await expect(button(t.retry)).toBeEnabled();
    await doubleTap(page, t.retry);
    if (action === 'move') await expect(when(page, free.time)).toBeVisible();
    else await expect(page.getByRole('heading', { name: t.visit.cancelled })).toBeVisible();
    expect(changes()).toHaveLength(2);
    expect(changes()[0]!.key).toBeTruthy();
    expect(changes()[1]!.key).toBe(changes()[0]!.key);
    expect(server.moves + server.cancels).toBe(1);
  });

  test(`${action}: a lost answer is checked with the server instead of being sent again`, async ({
    page,
  }) => {
    const { t, button, server, free, changes } = await bookVisit(page, app.url);
    server.answers.push((route, apply) => {
      apply();
      return route.abort('connectionreset');
    });
    await button(t.visit[action]).click();
    if (action === 'move') await button(free.time).click();
    await button(action === 'move' ? t.visit.moveYes : t.visit.cancelYes).click();
    if (action === 'move') await expect(when(page, free.time)).toBeVisible();
    else await expect(page.getByRole('heading', { name: t.visit.cancelled })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(changes()).toHaveLength(1);
    expect(server.moves + server.cancels).toBe(1);
  });
}

for (const guest of [false, true]) {
  const who = guest ? 'a guest' : 'a signed-in client';
  test(`products go 1 → 2 → 0 for ${who}, and the visit is moved and cancelled`, async ({
    page,
  }) => {
    const logs: string[] = [];
    page.on('console', (message) => logs.push(message.text()));
    const booked = await bookVisit(page, app.url, { choose: 1, guest });
    const { t, button, server, free, changes } = booked;
    await enlargeText(page.getByRole('heading', { name: t.book.doneTitle }));
    await expectAuditTextFits(
      card(page).getByRole('heading', { name: bookingDoneWords.pl.reserved }),
    );
    await expectAuditTextFits(card(page).getByText(product.name + ' × 1', { exact: true }));
    await expectAuditTextFits(card(page).getByText(/^120\s*zł, płatność w salonie$/));
    await button(bookingDoneWords.pl.change).click();
    const picker = page.getByTestId('visit-product-picker');
    const tap = (name: string) =>
      picker.getByRole('button', { name: name + ': ' + product.name, exact: true }).click();
    await tap(t.visitProducts.reserve);
    await expect(picker.getByText('2', { exact: true })).toBeVisible();
    await picker.getByRole('button', { name: 'Gotowe' }).click();
    await expect(picker).toHaveCount(0);
    await expect(card(page).getByText(product.name + ' × 2', { exact: true })).toBeVisible();
    await expect(card(page).getByText(/^240\s*zł, płatność w salonie$/)).toBeVisible();

    await button(bookingDoneWords.pl.change).click();
    await tap(cartText.pl.decrease);
    await expect(picker.getByText('1', { exact: true })).toBeVisible();
    await tap(cartText.pl.decrease);
    await expect.poll(() => server.reservations.length).toBe(0);
    await picker.getByRole('button', { name: 'Gotowe' }).click();
    await expect(card(page).getByText(product.name)).toHaveCount(0);
    // Nothing is put aside: only the button is left.
    await expect(card(page)).toHaveText(bookingProductsWords.pl.heading);

    await button(t.visit.move).click();
    await button(free.time).click();
    await button(t.visit.moveYes).click();
    await expect(when(page, free.time)).toBeVisible();
    await button(t.visit.cancel).click();
    await button(t.visit.cancelYes).click();
    await expect(page.getByRole('heading', { name: t.visit.cancelled })).toBeVisible();
    expect([server.moves, server.cancels]).toEqual([1, 1]);
    const base = guest ? '/v1/public/appointments/' + TOKEN : '/v1/client/appointments/visit';
    expect(changes().map(({ path }) => path)).toEqual([
      `POST ${base}/reschedule`,
      `POST ${base}/cancel`,
    ]);
    for (const { authorization, key } of changes()) {
      expect(Boolean(authorization)).toBe(!guest);
      expect(key).toBeTruthy();
    }
    expect(logs.filter((line) => line.includes(TOKEN))).toEqual([]);
  });
}

test('past the deadline there is only the call to the salon', async ({ page }) => {
  const { t, button } = await bookVisit(page, app.url, { canChange: false });
  await enlargeText(page.getByRole('heading', { name: t.book.doneTitle }));
  await expectAuditTextFits(page.getByText(t.visit.tooLateHint));
  await expect(button(t.visit.move)).toHaveCount(0);
  await expect(button(t.visit.cancel)).toHaveCount(0);
  await expectAuditTextFits(page.getByText(`${t.visit.callSalon} ${salonPhone}`));
  await expect(button(t.visit.addToCalendar)).toBeVisible();
});

test('the deadline passes while the question is open', async ({ page }) => {
  const { t, button, server } = await bookVisit(page, app.url);
  server.answers.push((route) =>
    route.fulfill({ status: 409, json: { error: { code: 'TOO_LATE_TO_CHANGE' } } }),
  );
  await button(t.visit.cancel).click();
  await button(t.visit.cancelYes).click();
  await expect(page.getByRole('alert')).toHaveText(t.visit.tooLate);
  await expect(button(t.visit.move)).toHaveCount(0);
  await expect(button(t.visit.cancel)).toHaveCount(0);
  await expect(button(`${t.visit.callSalon} ${salonPhone}`)).toBeVisible();
  await expect(when(page, '10:35')).toBeVisible();
  expect(server.cancels).toBe(0);
});

for (const canChange of [true, false]) {
  test(`a visit waiting for the salon keeps its wording, changes ${canChange ? 'allowed' : 'refused'}`, async ({
    page,
  }) => {
    const { t, button, free } = await bookVisit(page, app.url, {
      awaitingApproval: true,
      canChange,
    });
    await expect(page.getByText(t.book.doneLeadWaiting)).toBeVisible();
    await expect(page.getByText(t.book.doneLead)).toHaveCount(0);
    await expect(button(t.visit.addToCalendar)).toHaveCount(0);
    await expect(button(t.visit.move)).toHaveCount(canChange ? 1 : 0);
    await expect(button(t.visit.cancel)).toHaveCount(canChange ? 1 : 0);
    if (!canChange) return;
    await button(t.visit.move).click();
    await button(free.time).click();
    await button(t.visit.moveYes).click();
    await expect(when(page, free.time)).toBeVisible();
    await expect(page.getByRole('heading', { name: t.book.doneTitleWaiting })).toBeVisible();
    await expect(button(t.visit.addToCalendar)).toHaveCount(0);
  });
}

test('says which product was not put aside', async ({ page }) => {
  const { t, button } = await bookVisit(page, app.url, { choose: 2, refuseProducts: true });
  await enlargeText(page.getByRole('heading', { name: t.book.doneTitle }));
  await expectAuditTextFits(
    card(page).getByText(
      fill(t.visitProducts.reserveUnconfirmed, { n: `2 (${product.name} × 2)` }),
    ),
  );
  await expect(card(page).getByRole('heading')).toHaveCount(0);
  await expect(button(bookingProductsWords.pl.heading)).toBeVisible();
});

test('chosen products are sent with the booking, the same after a lost answer', async ({
  page,
}) => {
  const bookings: { key?: string; body: { products?: unknown } }[] = [];
  const { server } = await bookVisit(page, app.url, {
    choose: 2,
    before: async () => {
      await page.route('**/v1/client/holds/nz/confirm', async (route) => {
        const request = route.request();
        const key = request.headers()['idempotency-key'];
        bookings.push({ key, body: request.postDataJSON() as { products?: unknown } });
        if (bookings.length === 1) return route.abort('connectionreset');
        const appointment = await page.evaluate(async () =>
          (await fetch('/v1/client/appointments/visit')).json(),
        );
        const { id: productId, name, priceGrosze: unitPriceGrosze } = product;
        const reserved = { productId, name, unitPriceGrosze, quantity: 2, status: 'reserved' };
        const products = [{ ...reserved, reservationId: 'r1' }];
        await route.fulfill({ json: { manageToken: TOKEN, appointment, products } });
      });
      const { book, error } = DICTIONARIES.pl;
      await page.getByRole('button', { name: book.reserve, exact: true }).click();
      await expect(page.getByRole('alert')).toHaveText(error.network);
    },
  });
  expect(bookings[0]!.body.products).toEqual([{ productId: product.id, quantity: 2 }]);
  expect(bookings).toHaveLength(2);
  expect(bookings[1]).toEqual(bookings[0]);
  // Nothing is put aside a second time.
  await expect(page.getByText(/London Grooming Clay/).first()).toBeVisible();
  expect(server.writes).toEqual([]);
});

test("the footer shows the chosen specialist's own duration", async ({ page }) => {
  const { path, service, staff } = await mockBookingSteps(page);
  const own = { serviceId: service.id, priceGrosze: service.priceGrosze, durationMinutes: 90 };
  await page.route('**/v1/public/locations/studio-nz', (route) =>
    route.fulfill({
      json: {
        slug: 'studio-nz',
        name: 'Studio NZ',
        addressLine: 'Marszałkowska 1',
        city: 'Warszawa',
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        services: [service],
        categories: [],
        staff: [
          { ...staff, prices: [own] },
          { ...staff, id: 'Jan', displayName: 'Jan' },
        ],
        wishQuestions: { note: false, mood: false, drinks: [] },
      },
    }),
  );
  await page.goto(app.url + path);
  await expect(page.getByText(/^30 min · /)).toBeVisible();
  await page.getByRole('button', { name: /^Ola/ }).click();
  await expect(page.getByText('1 godz. 30 min', { exact: true })).toBeVisible();
});

test('a salon without products has no product card', async ({ page }) => {
  let read!: Promise<unknown>;
  await bookVisit(page, app.url, {
    products: [],
    before: async () => {
      read = page.waitForResponse('**/v1/client/appointments/visit/products');
    },
  });
  await read;
  await expect(page.getByText('Zmień termin')).toBeVisible();
  await expect(card(page)).toHaveCount(0);
});

test('× closes the screen and keeps the visit', async ({ page }) => {
  const { t, button, server, changes } = await bookVisit(page, app.url);
  await button(t.salon.closePhoto).click();
  await expect(page.getByRole('heading', { name: t.book.doneTitle })).toHaveCount(0);
  await expect(when(page, '10:35')).toHaveCount(0);
  expect(changes()).toEqual([]);
  expect(server.visit.status).toBe('confirmed');
});

for (const locale of LOCALES) {
  test(`the last screen fits 320 px at 130% in ${locale}`, async ({ page }) => {
    const { t, button } = await bookVisit(page, app.url, { locale, choose: 1 });
    await enlargeText(page.getByRole('heading', { name: t.book.doneTitle }));
    const words = bookingDoneWords[locale];
    for (const text of [
      t.book.doneLead,
      t.visit.move,
      words.reserved,
      words.change,
      t.visit.addToCalendar,
      t.visit.directions,
      words.share,
      t.book.toVisits,
    ])
      await expectAuditTextFits(page.getByText(text, { exact: true }));
    for (const name of [t.visit.move, t.visit.cancel, words.change, t.salon.closePhoto]) {
      const box = (await button(name).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
    }
    await expectNoSideScroll(page);
  });
}
