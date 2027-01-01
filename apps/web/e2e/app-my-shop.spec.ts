import { simpleShopWords } from '../../mobile-business/src/screens/simpleShopWords';
import { seedVerifiedSeller } from './verified-seller';
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import { serveApp } from './mobile-app';
import { backInShop, openShopSettings, openStock } from './shop-screens';

/**
 * Task Q3 (part 2c): "Sklep" in the business app (web preview of apps/mobile-business). The
 * owner shows a pomade to clients on the phone, picks its card from the platform catalogue by the
 * EAN and switches "Sprzedawaj też w Sklepie" on; a wax is added already shown to clients.
 * Screenshots Q3-my-shop-app, Q3-my-shop-app-card.
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `shop-app-owner-${run}@example.com`;
const OTHER = `shop-app-other-${run}@example.com`;
const EAN = `591${String(Date.now()).slice(-10)}`;
const PHONE = { width: 320, height: 700 };

const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/screenshots/${name}.png` });

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

async function salonOf(api: APIRequestContext, email: string, name: string, verified = true) {
  await json(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, name: 'Właściciel' },
    }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  await json(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token!) } }),
  );
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  const auth = { Authorization: `Bearer ${login.accessToken}` };
  const org = await json<{ id: string }>(
    await api.post('/v1/organizations', { headers: auth, data: { name } }),
  );
  const location = await json<{ id: string }>(
    await api.post(`/v1/organizations/${org.id}/locations`, {
      headers: auth,
      data: {
        name,
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
        onlineBookingEnabled: true,
        bookingTerms: '# Regulamin\n\nWizyta jest bezpłatna do odwołania.',
        privacyPolicy: `# Prywatność\n\nAdministratorem danych jest ${name}.`,
      },
    }),
  );
  if (verified) seedVerifiedSeller(location.id);
  return { auth, base: `/v1/organizations/${org.id}/locations/${location.id}` };
}

/** The business app's sign-in: email → code from Mailpit → the day calendar. */
async function signInToApp(app: Page, url: string, email: string) {
  await app.goto(url);
  await app.getByLabel('E-mail lub telefon').fill(email);
  await app.getByRole('button', { name: 'Wyślij kod' }).click();
  const mail = await waitForEmail(email, /Kod logowania do aplikacji salonu/);
  await app.getByLabel('Kod', { exact: true }).fill(/\b(\d{6})\b/.exec(mail.text)![1]!);
  await app.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(app.getByRole('button', { name: 'Dziś' })).toBeVisible();
}

test('"Sklep" in the business app: shown to clients, a catalogue card, the Shop (task Q3)', async ({
  browser,
  request,
}) => {
  // Another salon made the card and sells it.
  const other = await salonOf(request, OTHER, `Inny Salon ${run}`);
  const card = await json<{ id: string }>(
    await request.post(`${other.base}/shop/catalog`, {
      headers: other.auth,
      data: { name: 'Reuzel Pink Pomade', brand: 'Reuzel', ean: EAN, category: 'styling' },
    }),
  );
  await json(
    await request.post(`${other.base}/products`, {
      headers: other.auth,
      data: {
        name: 'Reuzel Pink',
        priceGrosze: 7900,
        catalogProductId: card.id,
        inSalonShop: true,
      },
    }),
  );
  // Our salon: a pomade in the stock list only.
  const salon = await salonOf(request, OWNER, `Sklep App ${run}`);
  await json(
    await request.post(`${salon.base}/products`, {
      headers: salon.auth,
      data: { name: 'Pomada Reuzel różowa', priceGrosze: 5900, stockQuantity: 4 },
    }),
  );

  const businessApp = await serveApp('mobile-business');
  try {
    const context = await browser.newContext({
      viewport: PHONE,
      locale: 'pl-PL',
      isMobile: true,
      extraHTTPHeaders: freshAddress(),
    });
    const app = await context.newPage();
    await signInToApp(app, businessApp.url, OWNER);
    await app.getByRole('tab', { name: 'Sklep', exact: true }).click();
    await expect(app.getByRole('heading', { name: 'Sklep', exact: true })).toBeVisible();
    await expect(app.getByRole('heading', { name: 'Produkty', exact: true })).toBeVisible();
    // The count is among the stock tools: "⚙ Ustawienia" → "Magazyn".
    const shown = async (text: string) => {
      await openStock(app);
      await expect(app.getByText(text)).toBeVisible();
      await backInShop(app);
      await backInShop(app);
    };
    const productName = app.getByText('Pomada Reuzel różowa');
    await expect(productName).toBeVisible();
    expect(await productName.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
      1,
    );
    await expect(app.getByText(/4 szt\./)).toBeVisible();
    await shown('Pokazane klientom: 0 z 1 produktu.');
    const row = app.getByRole('button', { name: 'Pomada Reuzel różowa', exact: true });
    await row.click();

    const salonSwitch = app.getByRole('switch', { name: simpleShopWords.pl.salon });
    await expect(salonSwitch).not.toBeChecked();
    await salonSwitch.click();
    await expect(salonSwitch).toBeChecked();
    await backInShop(app);
    await shown('Pokazane klientom: 1 z 1 produktu.');
    await row.click();
    await expect(salonSwitch).toBeChecked();
    await expect(app.getByText(/wybierz kartę produktu z katalogu/)).toBeVisible();
    await shot(app, 'Q3-my-shop-app');

    await app.getByRole('button', { name: 'Więcej', exact: true }).click();
    // The card by its EAN — the other salon's one.
    await app.getByRole('button', { name: 'Wybierz z katalogu' }).click();
    await app.getByLabel('Nazwa, marka lub kod EAN').fill(EAN);
    await expect(app.getByText(/Reuzel Pink Pomade · Reuzel · EAN/)).toBeVisible();
    await expect(app.getByText(/liczba salonów: 1/)).toBeVisible();
    await shot(app, 'Q3-my-shop-app-card');
    await app.getByRole('button', { name: 'Wybierz kartę Reuzel Pink Pomade' }).click();
    await expect(app.getByText(/Karta w katalogu: Reuzel Pink Pomade/)).toBeVisible();
    await expect(app.getByText(/liczba salonów: 2/)).toBeVisible();

    // Now the Shop too.
    const market = app.getByRole('switch', { name: simpleShopWords.pl.market });
    await market.click();
    await expect(market).toBeChecked();

    // A wax, shown to clients at once.
    await backInShop(app);
    await app.getByRole('button', { name: '+ Dodaj produkt', exact: true }).click();
    await app.getByLabel('Nazwa', { exact: true }).fill('Wosk matowy');
    await app.getByRole('button', { name: 'Dalej', exact: true }).click();
    await app.getByLabel('Cena dla klienta', { exact: true }).fill('39,90');
    await app.getByLabel('Sztuk', { exact: true }).fill('10');
    const visible = app.getByRole('switch', { name: 'Strona salonu' });
    await expect(visible).toBeChecked();
    await visible.click();
    await expect(visible).not.toBeChecked();
    await visible.click();
    await app.getByRole('button', { name: 'Zapisz produkt', exact: true }).click();
    await expect(app.getByText('Wosk matowy', { exact: true })).toBeVisible();
    await expect(app.getByRole('button', { name: 'Wosk matowy' })).not.toContainText(
      'Na stronie salonu',
    );
    await shown('Pokazane klientom: 2 z 2 produktów.');

    // What the "Sklep" tab answers.
    const shop = await json<{ products: { id: string; offers: { priceGrosze: number }[] }[] }>(
      await request.get('/v1/public/shop/products', { params: { q: EAN } }),
    );
    expect(shop.products.map((p) => p.id)).toEqual([card.id]);
    expect(shop.products[0]?.offers.map((o) => o.priceGrosze)).toEqual([5900]);
    await context.close();
  } finally {
    businessApp.server.close();
  }
});

test('A06 · the owner creates a seller and reopens the submitted profile at 320px', async ({
  browser,
  request,
}) => {
  const email = `seller-a06-${run}@example.com`;
  await salonOf(request, email, 'Studio A06 ' + run, false);
  const business = await serveApp('mobile-business');
  const context = await browser.newContext({
    viewport: PHONE,
    locale: 'pl-PL',
    isMobile: true,
    extraHTTPHeaders: freshAddress(),
  });
  try {
    const page = await context.newPage();
    await signInToApp(page, business.url, email);
    await page.getByRole('tab', { name: 'Sklep', exact: true }).click();
    await openShopSettings(page);
    const button = (name: string | RegExp) =>
      page.getByRole('button', { name, exact: typeof name === 'string' });
    const profile = button('Profil sprzedawcy');
    await profile.click();
    await button(/^Utwórz profil dla/).click();
    await expect(page.getByText('Weryfikacja · Wersja robocza')).toBeVisible();
    await button('Typ sprzedawcy · Wybierz').click();
    await button('Barbershop').click();
    await button('Kraj rejestracji firmy · Wybierz').click();
    await button('Deutschland').click();
    await button('Kraj zwrotu · Wybierz').click();
    await button('Polska').click();
    for (const [label, value] of [
      ['Pełna nazwa firmy', 'Studio A06'],
      ['Numer rejestracyjny firmy', '12345'],
      ['Adres siedziby z kodem pocztowym', 'Markt 1, 10115 Berlin'],
      ['Status podatkowy', 'VAT'],
      ['Imię i nazwisko przedstawiciela', 'Jan Nowak'],
      ['E-mail kontaktowy', email],
      ['Telefon kontaktowy', '+48500123456'],
      ['Adres do zwrotów z kodem pocztowym', 'Polna 5, 00-001 Warszawa'],
    ] as const)
      await page.getByLabel(label, { exact: true }).fill(value);
    const submit = button('Wyślij do weryfikacji');
    await submit.click();
    await expect(page.getByText(/Potwierdź akceptację umowy/)).toBeVisible();
    await page.getByRole('checkbox', { name: /Akceptuję/ }).click();
    await submit.click();
    await expect(page.getByText('Profil wysłany do weryfikacji.')).toBeVisible();
    await profile.click();
    await profile.click();
    await expect(page.getByText('Weryfikacja · W trakcie')).toBeVisible();
    await expect(page.getByText('Zezwolenia na sprzedaż · Brak')).toBeVisible();
    await expect(button('Typ sprzedawcy · Barbershop')).toBeVisible();
    await expect(page.getByLabel('Adres do zwrotów z kodem pocztowym')).toHaveValue(
      'Polna 5, 00-001 Warszawa',
    );
    await expect(page.getByRole('checkbox', { name: /Akceptuję/ })).not.toBeChecked();
  } finally {
    await context.close();
    business.server.close();
  }
});
