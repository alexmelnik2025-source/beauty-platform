import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { BASE, withBrand, type ThemeName } from '../../mobile-client/src/palette';
import { appearanceWords } from '../../mobile-client/src/screens/appearanceWords';
import { mockBookingSteps } from './booking-steps-fixture';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

const t = DICTIONARIES.pl;
const words = appearanceWords.pl;
const brandColor = '#A72B61';
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ locale: 'pl', viewport: { width: 390, height: 844 } });

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const rgb = (hex: string) =>
  `rgb(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(', ')})`;
const painted = (control: Locator, color: string) =>
  expect(control).toHaveCSS('background-color', rgb(color));

async function mockBrandedSalon(page: Page) {
  const { service, staff } = await mockBookingSteps(page);
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'token'));
  await page.route('**/v1/client/me', (r) =>
    r.fulfill({ json: { id: 'anna', email: 'anna@example.com', name: 'Anna', locale: 'pl' } }),
  );
  await page.route('**/v1/public/locations/studio-nz', (r) =>
    r.fulfill({
      json: {
        slug: 'studio-nz',
        name: 'Studio NZ',
        addressLine: 'Marszałkowska 1',
        city: 'Warszawa',
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        brandColor,
        services: [service],
        categories: [],
        languages: [],
        photos: [],
        todayHours: { date: '2027-01-12', intervals: [] },
        openingHours: [],
        staff: [staff],
      },
    }),
  );
}

async function choose(page: Page, theme: ThemeName) {
  await openClientTab(page, 'profile');
  await button(page, words.title).click();
  await page.getByRole('radio', { name: theme, exact: true }).click();
}

test('the chosen theme works at once, keeps the screen open and stays after a reload', async ({
  page,
}) => {
  await mockBrandedSalon(page);
  await page.goto(app.url);
  await openClientTab(page, 'profile');
  await expect(button(page, words.title)).toContainText('Classic');
  await button(page, words.title).click();
  await expect(page.getByRole('radio')).toHaveCount(5);
  await expect(page.getByRole('radio', { name: 'Classic' })).toBeChecked();

  const midnight = page.getByRole('radio', { name: 'Midnight' });
  await midnight.click();
  await expect(midnight).toBeChecked();
  await expect(page.getByRole('heading', { name: words.title })).toBeVisible();
  await painted(midnight, BASE.Midnight.card);
  await painted(page.locator('body'), BASE.Midnight.page);

  await page.reload();
  await painted(page.locator('body'), BASE.Midnight.page);
  await painted(page.getByText(t.catalog.searchGo, { exact: true }), BASE.Midnight.accent);
  await openClientTab(page, 'profile');
  await expect(button(page, words.title)).toContainText('Midnight');

  await choose(page, 'Classic');
  await button(page, t.salon.back).click();
  await expect(button(page, words.title)).toContainText('Classic');
});

for (const theme of ['Classic', 'Midnight'] as const)
  test(`${theme}: the salon and its booking have the salon's colour, the rest does not`, async ({
    page,
  }) => {
    const accent = withBrand(BASE[theme], brandColor).accent;
    expect(accent).not.toBe(BASE[theme].accent);
    await mockBrandedSalon(page);
    await page.goto(app.url);
    await choose(page, theme);

    await page.goto(app.url + '/pl/b/studio-nz');
    const book = button(page, t.salon.book).last();
    await painted(book, accent);
    await book.click();
    await button(page, /^Strzyżenie/)
      .first()
      .click();
    // One specialist: the time comes next, with the nearest free day chosen.
    // The open search waits under the booking: its own tab "Lista" is pressed too.
    await painted(page.locator('[aria-pressed=true]').filter({ visible: true }).first(), accent);
    await button(page, '11:00').click();
    await painted(button(page, t.book.next), accent);

    await page.goto(app.url + '/pl/b/studio-nz');
    await painted(book, accent);
    await button(page, t.salon.back).first().click();
    await openClientTab(page, 'home');
    await painted(page.getByText(t.catalog.searchGo, { exact: true }), BASE[theme].accent);
    await openClientTab(page, 'profile');
    await expect(button(page, words.title)).toContainText(theme);
  });
