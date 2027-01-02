import { expect, test, type Page } from '@playwright/test';
import { serveApp } from './mobile-app';
import { enlargeText } from './app-audit-client-fixture';
import { mockBookingSteps } from './booking-steps-fixture';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test('four Polish booking steps at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 750 });
    const { path } = await mockBookingSteps(page, '11:00', {
      mood: false,
      note: false,
      drinks: [],
    });
    let released = false;
    await page.route('**/v1/public/holds/nz/release', (r) => {
      expect(r.request().postDataJSON()).toEqual({ holdToken: 'token' });
      released = true;
      return r.fulfill({ status: 204 });
    });
    await page.goto(app.url + path);
    await enlargeText(
      page.getByRole('heading', { name: 'Wybierz specjalistę', exact: true }),
      width,
    );
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
    const footer = page.getByTestId('booking-step-footer');
    async function checkStep(n: number, title: string) {
      await expect(page.getByText('Krok ' + n + ' z 4', { exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
      const summary = n >= 3 ? page.getByText(/^Strzyżenie · Ola ·/) : footer;
      await expect(summary).toContainText('Strzyżenie');
      await expect(footer).toContainText(/80\s*zł/);
      if (n === 2) {
        // Nothing is chosen for the client: no button, no time, only the service.
        await expect(footer.getByRole('button')).toHaveCount(0);
        await expect(footer.getByText('30 min', { exact: true })).toBeVisible();
        await expect(footer).not.toContainText('11:00');
      } else
        await expect(
          footer.getByRole('button', { name: n === 4 ? 'Umów wizytę' : 'Dalej', exact: true }),
        ).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
    await checkStep(1, 'Wybierz specjalistę');
    const cards = page.getByRole('button', { name: /^(Dowolny specjalista,|Ola,|Jan,)/ });
    await expect(cards.first()).toHaveAccessibleName(
      /Dowolny specjalista, Najszybszy wolny termin/,
    );
    await expect(cards.nth(1)).toHaveAccessibleName(/Ola,.*★ 4,8.*80\s*zł/);
    await cards.first().click();
    await checkStep(2, 'Wybierz termin');
    await button('‹ Wróć').click();
    await checkStep(1, 'Wybierz specjalistę');
    await button('Dalej').click();
    await button('11:00').click();
    await checkStep(3, 'Twoja wizyta');
    await page.getByLabel('Imię i nazwisko', { exact: true }).fill('Anna Nowak');
    await page.getByLabel('Telefon', { exact: true }).fill('600100200');
    await button('Dalej').click();
    await checkStep(4, 'Podsumowanie');
    await expect(page.getByText(/^Strzyżenie · Ola ·/)).toBeVisible();
    await expect(page.getByText(/^11:00 ·/)).toBeVisible();
    await expect(footer).toContainText(/80\s*zł/);
    await expect(footer).toContainText('płatność w salonie');
    await expect(footer).not.toContainText(/Strzyżenie|Ola|11:00/);
    await button('‹ Wróć').click();
    await checkStep(3, 'Twoja wizyta');
    await expect(page.getByLabel('Telefon', { exact: true })).toHaveValue('600100200');
    await button('Zamknij').click();
    await expect(footer).toHaveCount(0);
    await expect.poll(() => released).toBe(true);
  });
}

const known = { email: 'anna@example.com', name: 'Anna Nowak', phone: '+48600100200' };
async function openTimes(page: Page, options: { asks: boolean; contact?: typeof known }) {
  await page.setViewportSize({ width: 390, height: 844 });
  const { asks, contact = known } = options;
  const wishes = { mood: asks, note: asks, drinks: [] };
  const { path, slot, service, staff } = await mockBookingSteps(page, '11:00', wishes, true);
  await page.route('**/v1/client/me/contact', (r) => r.fulfill({ json: contact }));
  await page.route('**/v1/public/holds/nz/photos', (r) => r.fulfill({ json: { items: [] } }));
  const bookings: unknown[] = [];
  await page.route('**/v1/client/holds/nz/confirm', (r) => {
    bookings.push(r.request().postDataJSON());
    if (bookings.length > 1)
      return r.fulfill({
        json: {
          manageToken: 'nz',
          appointment: { id: 'visit', status: 'confirmed', ...slot, service, staff },
        },
      });
    return r.fulfill({
      status: 400,
      json: { error: { code: 'VALIDATION_ERROR', details: [{ path: 'phone' }] } },
    });
  });
  await page.goto(app.url + path);
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
  async function at(progress: string | null, title: string) {
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    if (progress) await expect(page.getByText(progress, { exact: true })).toBeVisible();
    else await expect(page.getByText(/^Krok /)).toHaveCount(0);
  }
  await button(/^Dowolny specjalista,/).click();
  return { button, at, bookings, name: page.getByLabel('Imię i nazwisko', { exact: true }) };
}
const mood = 'Jak chcesz spędzić wizytę?';

test('a known client goes from the time to the summary and its wishes', async ({ page }) => {
  const { button, at, bookings, name } = await openTimes(page, { asks: true });
  const wishes = page.getByTestId('summary-wishes');
  const details = page.getByTestId('summary-contact');
  await at('Krok 2 z 3', 'Wybierz termin');
  await expect(button('Dalej')).toHaveCount(0);
  await button('11:00').click();
  await at('Krok 3 z 3', 'Podsumowanie');
  await expect(name).toHaveCount(0);
  await expect(wishes).toContainText('Dodaj');
  await button('‹ Wróć').click();
  // The held time is chosen already, so here the button leads on.
  await at('Krok 2 z 3', 'Wybierz termin');
  await expect(button('11:00')).toHaveAttribute('aria-pressed', 'true');
  await button('Dalej').click();
  // The wishes are opened from the summary, they are not a step.
  await wishes.click();
  await at(null, mood);
  await expect(button('Pokaż, co chcesz')).toBeVisible();
  await button('W ciszy').click();
  await at('Krok 3 z 3', 'Podsumowanie');
  await expect(wishes).toContainText('W ciszy');
  await expect(details).toHaveAccessibleName(new RegExp(known.phone.replace('+', '\\+')));
  await expect(button('Pokaż, co chcesz')).toHaveCount(0);

  // The row opens the details and leads back to the summary either way.
  await details.click();
  await at(null, 'Twoja wizyta');
  await expect(name).toHaveValue(known.name);
  await button('‹ Wróć').click();
  await at('Krok 3 z 3', 'Podsumowanie');
  await details.click();
  await name.fill('Jan Nowak');
  await button('Dalej').click();
  await at('Krok 3 z 3', 'Podsumowanie');
  await expect(page.getByText('Jan Nowak', { exact: true })).toBeVisible();

  // Details refused by the server are asked for, then the summary follows at once.
  await button('Umów wizytę').click();
  await at(null, 'Twoja wizyta');
  const phone = page.getByLabel('Telefon', { exact: true });
  await expect(phone).toHaveAttribute('aria-invalid', 'true');
  await phone.fill('600200300');
  await button('Dalej').click();
  await at('Krok 3 z 3', 'Podsumowanie');
  await button('Umów wizytę').click();
  await expect(page.getByRole('heading', { name: 'Do zobaczenia!' })).toBeVisible();
  expect(bookings[1]).toMatchObject({
    name: 'Jan Nowak',
    phone: '+48600200300',
    wishes: { mood: 'quiet' },
  });
});

test('without wishes the summary follows the time and offers the photos', async ({ page }) => {
  const { button, at, name } = await openTimes(page, { asks: false });
  await at('Krok 2 z 3', 'Wybierz termin');
  await button('11:00').click();
  await at('Krok 3 z 3', 'Podsumowanie');
  await page.getByTestId('summary-wishes').click();
  await expect(page.getByRole('region', { name: 'Pokaż, co chcesz' })).toBeVisible();
  await button('‹ Wróć').click();
  await at('Krok 3 z 3', 'Podsumowanie');
  // Another time chosen from the open details still leads to the summary.
  await page.getByTestId('summary-contact').click();
  await expect(name).toBeVisible();
  await button('Zmień termin').click();
  await at('Krok 2 z 3', 'Wybierz termin');
  await button('Dalej').click();
  await at('Krok 3 z 3', 'Podsumowanie');
  await button('‹ Wróć').click();
  await at('Krok 2 z 3', 'Wybierz termin');
});

test('an unusable saved phone keeps the details step', async ({ page }) => {
  const { button, at, name } = await openTimes(page, {
    asks: false,
    contact: { ...known, phone: '12' },
  });
  await at('Krok 2 z 4', 'Wybierz termin');
  await button('11:00').click();
  await at('Krok 3 z 4', 'Twoja wizyta');
  await expect(name).toHaveValue(known.name);
  await button('Dalej').click();
  await expect(page.getByLabel('Telefon', { exact: true })).toHaveAttribute('aria-invalid', 'true');
});

test('a time picked before the profile arrives waits, then goes on', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const { path } = await mockBookingSteps(page);
  await page.route('**/v1/client/me/contact', async (r) => {
    await gate;
    return r.fulfill({ json: known });
  });
  await page.goto(app.url + path);
  await page.getByRole('button', { name: /^Dowolny specjalista,/ }).click();
  await page.getByRole('button', { name: '11:00', exact: true }).click();
  await expect(page.getByTestId('booking-selection')).toContainText('11:00');
  await expect(page.getByLabel('Imię i nazwisko', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/^Krok /)).toHaveCount(0);
  release();
  await expect(page.getByRole('heading', { name: 'Podsumowanie' })).toBeVisible();
  await expect(page.getByText('Krok 3 z 3', { exact: true })).toBeVisible();
});
