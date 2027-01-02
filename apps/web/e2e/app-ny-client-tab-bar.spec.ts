import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { expect, test } from '@playwright/test';
import { pl } from '../../mobile-client/src/locales/pl';
import { mockEmptyBasket } from './market-fixture';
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
    await mockEmptyBasket(page);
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
    await bar.evaluate((el) => {
      for (const control of el.querySelectorAll('[role=tab]')) {
        const label = control.lastElementChild as HTMLElement;
        label.style.fontSize = parseFloat(getComputedStyle(label).fontSize) * 1.3 + 'px';
      }
    });
    const labels = ['Główna', 'Market', 'Wizyty', 'Profil'];
    await expect(bar.getByRole('tab')).toHaveText(labels);
    const search = page.getByRole('button', { name: homeWords('pl').search, exact: true });
    await search.click();
    await expect(heading(pl.catalog.title)).toBeVisible();
    await tab('Główna').click();
    for (const label of labels) {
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
      if (label === 'Główna') await expect(search).toBeVisible();
      else {
        await expect(search).toHaveCount(0);
        const title =
          label === 'Market'
            ? label
            : label === 'Wizyty'
              ? pl.discovery.emptyVisits
              : pl.discovery.emailCode;
        await expect(heading(title)).toBeVisible();
        if (label === 'Wizyty')
          await expect(page.getByRole('textbox', { name: pl.signIn.email })).toHaveCount(0);
      }
    }
    const destination = width === 320 ? 'Profil' : 'Wizyty';
    await tab(destination).click();
    if (destination === 'Wizyty')
      await page.getByRole('button', { name: pl.signIn.confirm, exact: true }).click();
    await page.getByLabel(pl.signIn.email, { exact: true }).fill(person.email);
    await page.getByRole('button', { name: pl.signIn.sendCode }).click();
    await page.getByLabel(pl.signIn.code, { exact: true }).fill('123456');
    await page.getByRole('button', { name: pl.signIn.confirm }).click();
    await expect(tab(destination)).toHaveAttribute('aria-selected', 'true');
    await expect(heading(destination === 'Profil' ? 'Profil' : pl.visits.title)).toBeVisible();
    for (const [label, title] of [
      ['Główna', pl.discovery.recommended],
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
  await expect(page.getByRole('heading', { name: pl.book.chooseMaster })).toBeVisible();
  await expect(page.getByRole('textbox', { name: pl.signIn.email, exact: true })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Główna' })).toHaveCount(0);
  await page.getByRole('button', { name: pl.book.back, exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Główna', selected: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: pl.discovery.recommended })).toBeVisible();
});
