import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { enlargeText } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

for (const width of [320, 390]) {
  test('guest navigation and sign-in return at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    const person = { id: 'ny', email: 'ny@example.test', locale: 'pl' };
    await page.route('**/v1/**', (r) =>
      r.fulfill({ json: { items: [], salons: [], total: 0, openNowCount: 0 } }),
    );
    await page.route('**/client/auth/code', (r) =>
      r.fulfill({ json: { codeExpiresAt: new Date(Date.now() + 600000).toISOString() } }),
    );
    await page.route('**/client/auth/verify', (r) =>
      r.fulfill({ json: { person, token: 'ny-session' } }),
    );
    await page.goto(app.url);
    const tab = (name: string) => page.getByRole('tab', { name, exact: true });
    const heading = (name: string) => page.getByRole('heading', { name, exact: true });
    await expect(tab('Główna')).toHaveAttribute('aria-selected', 'true');
    const bar = page.getByRole('tablist').filter({ has: tab('Główna') });
    const visits = page.getByRole('button', { name: pl.signIn.title, exact: true });
    const search = page.getByLabel(pl.catalog.startSearch, { exact: true });
    await enlargeText(search, width);
    await expect(search).toBeInViewport();
    await expect(visits).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByLabel(pl.signIn.email, { exact: true })).toBeHidden();
    await expect(page.getByRole('button', { name: pl.catalog.bestRated })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    for (const label of ['Główna', 'Szukaj', 'Wizyty', 'Market', 'Profil']) {
      const control = tab(label);
      await control.click();
      await expect(control).toHaveAttribute('aria-selected', 'true');
      await expect(control.getByText(label, { exact: true })).toHaveCSS(
        'color',
        'rgb(47, 85, 212)',
      );
      await expect(bar.getByRole('tab', { selected: true })).toHaveCount(1);
      const fits = await control.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el.lastElementChild!);
        const text = range.getBoundingClientRect(),
          box = el.getBoundingClientRect();
        return text.left >= box.left && text.right <= box.right && box.bottom <= innerHeight;
      });
      expect(fits).toBe(true);
      if (label === 'Market' || label === 'Szukaj')
        await expect(heading(label === 'Market' ? 'Market' : pl.catalog.title)).toBeVisible();
      else await expect(visits).toHaveAttribute('aria-expanded', 'false');
    }
    const destination = width === 320 ? 'Profil' : 'Wizyty';
    await tab(destination).click();
    await visits.click();
    await expect(visits).toHaveAttribute('aria-expanded', 'true');
    await page.getByLabel(pl.signIn.email, { exact: true }).fill(person.email);
    await page.getByRole('button', { name: pl.signIn.sendCode }).click();
    await page.getByLabel(pl.signIn.code, { exact: true }).fill('123456');
    await page.getByRole('button', { name: pl.signIn.confirm }).click();
    await expect(tab(destination)).toHaveAttribute('aria-selected', 'true');
    await expect(heading(destination === 'Profil' ? 'Profil' : pl.visits.title)).toBeVisible();
    for (const [label, title] of [
      ['Główna', pl.visits.title],
      ['Szukaj', pl.catalog.title],
      ['Wizyty', pl.visits.title],
      ['Market', 'Market'],
      ['Profil', 'Profil'],
    ] as const) {
      await tab(label).click();
      await expect(tab(label)).toHaveAttribute('aria-selected', 'true');
      await expect(heading(title)).toBeVisible();
    }
    await expect(tab(pl.bonuses.tab)).toBeVisible();
    await expect(tab(pl.favorites.tab)).toBeVisible();
  });
}

test('service deep link opens booking over the tabs and Back returns home', async ({ page }) => {
  const id = 'aaaaaaaa-aaaa-4444-8888-aaaaaaaaaaaa';
  await page.route('**/v1/public/locations/ny', (r) =>
    r.fulfill({
      json: {
        slug: 'ny',
        name: 'Studio NY',
        currency: 'PLN',
        timezone: 'Europe/Warsaw',
        services: [{ id, name: 'Cut', durationMinutes: 30, priceGrosze: 5000 }],
        staff: [],
      },
    }),
  );
  await page.goto(app.url + '/pl/b/ny?service=' + id);
  await expect(page.getByRole('textbox', { name: pl.signIn.email, exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Główna' })).toHaveCount(0);
  await page.getByRole('button', { name: pl.book.back, exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Główna', selected: true })).toBeVisible();
  await expect(page.getByRole('button', { name: pl.signIn.title })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
});
