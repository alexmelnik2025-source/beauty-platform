import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';

/**
 * Task 386: the cabinet works with a screen reader — like the client pages (task 234): on every
 * page of the owner's menu (calendar, clients, services, team, reports, reviews, settings…) each
 * visible button and link has a name, on a phone and on a computer. Screenshot 386 (the menu).
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `cabinet-a11y-${run}@example.com`;
const OWNER_IP = freshAddress();
const PHONE = { width: 390, height: 844 };

const PAGES = [
  'calendar',
  'clients',
  'services',
  'team',
  'reports',
  'reviews',
  'loyalty',
  'happy-hours',
  'vouchers',
  'schedule',
  // Task 600: the shop pages added with Q3 / Q4 ("Mój sklep", "Integracje").
  'shop',
  'shop/orders',
  'shop/settings',
  'waitlist',
  'cancellation-guard',
  'history',
  'notifications',
  'settings',
  'online-booking',
  'more',
];

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

/** The owner with a salon: one service, one specialist (online booking stays off). */
async function ownerWithSalon(api: APIRequestContext): Promise<void> {
  await json(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email: OWNER, password: PASSWORD, name: 'A11y Owner' },
    }),
  );
  const mail = await waitForEmail(OWNER, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  await json(
    await api.post('/v1/auth/verify-email', { data: { token: decodeURIComponent(token!) } }),
  );
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email: OWNER, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  const owner = { Authorization: `Bearer ${login.accessToken}` };
  const org = await json<{ id: string }>(
    await api.post('/v1/organizations', { headers: owner, data: { name: `A11y Kabinet ${run}` } }),
  );
  const location = await json<{ id: string }>(
    await api.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        name: `A11y Kabinet ${run}`,
        addressLine: 'ul. Puławska 1',
        city: 'Warszawa',
        postalCode: '02-515',
      },
    }),
  );
  const base = `/v1/organizations/${org.id}/locations/${location.id}`;
  const service = await json<{ id: string }>(
    await api.post(`${base}/services`, {
      headers: owner,
      data: { name: 'Strzyżenie męskie', durationMinutes: 45, priceGrosze: 9000 },
    }),
  );
  await json(
    await api.post(`${base}/staff`, {
      headers: owner,
      data: { displayName: 'Marek', serviceIds: [service.id] },
    }),
  );
}

/** Visible buttons and links without a name a screen reader can say (as in task 234). */
async function unnamedControls(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('button, [role="button"], a[href]')]
      .filter((el) => el.getClientRects().length > 0)
      .filter((el) => {
        const label = [
          el.getAttribute('aria-label'),
          el.getAttribute('aria-labelledby') ? 'labelled' : null,
          el.getAttribute('title'),
          el.textContent,
        ]
          .map((text) => (text ?? '').trim())
          .find(Boolean);
        const picture = el.querySelector('img[alt]:not([alt=""]), svg[aria-label]');
        return !label && !picture;
      })
      .map((el) => el.outerHTML.slice(0, 160)),
  );
}

test('every button and link on the cabinet pages has a name (task 386)', async ({
  browser,
  request,
}) => {
  test.setTimeout(180_000);
  await ownerWithSalon(request);
  for (const viewport of [PHONE, { width: 1280, height: 900 }]) {
    const context = await browser.newContext({
      viewport,
      locale: 'pl-PL',
      timezoneId: 'Europe/Warsaw',
      extraHTTPHeaders: OWNER_IP,
    });
    const page = await context.newPage();
    await page.goto('/pl/login');
    await page.getByLabel('E-mail').fill(OWNER);
    await page.getByLabel('Hasło').fill(PASSWORD);
    await page.getByRole('button', { name: 'Zaloguj się' }).click();
    // Task 428: signing in opens the calendar directly (it used to stop on /pl/app now and then).
    await page.waitForURL(/\/pl\/app\/calendar/);
    // …and the app's start address (/pl/app, the PWA start_url) leads to the calendar too.
    await page.goto('/pl/app');
    await page.waitForURL(/\/pl\/app\/calendar/);
    for (const path of PAGES) {
      await page.goto(`/pl/app/${path}`);
      await page.waitForLoadState('networkidle');
      expect(await unnamedControls(page), `/pl/app/${path} (${viewport.width}px)`).toEqual([]);
    }
    if (viewport === PHONE) {
      await page.goto('/pl/app/more');
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: 'e2e/screenshots/386-cabinet-names.png' });
      // Task Q6: the language is a compact "PL ▾" in the header of "Więcej"; it opens the list.
      const lang = page.locator('.page-head .lang-menu');
      await lang.getByLabel('Język: PL').click();
      await expect(lang.getByRole('navigation', { name: 'Język' }).getByRole('link')).toHaveText([
        'PL',
        'UA',
        'RU',
        'EN',
      ]);
      await page.screenshot({ path: 'e2e/screenshots/q6-language-menu-phone.png' });
      await lang.getByRole('link', { name: 'UA' }).click();
      await page.waitForURL(/\/uk\/app\/more/);
      await expect(page.locator('.page-head .lang-menu summary')).toContainText('UA');
      await page.goto('/pl/app/more');
    }
    if (viewport !== PHONE) {
      // Owner 28.11.2026: on a computer the sidebar has two shelves, «Mój salon» and «Mój sklep»;
      // the pages of one item (Marketing: promotions, vouchers…) are tabs over the page.
      await page.goto('/pl/app/calendar');
      const menu = page.locator('.sidebar .menu');
      await expect(menu.getByTestId('menu-group-salon')).toHaveText('Mój salon');
      await expect(menu.getByTestId('menu-group-shop')).toHaveText('Mój sklep');
      // Owner 30.11.2026: «Mój salon» starts with the calendar; notifications are the bell above.
      await expect(page.getByTestId('sidebar-bell')).toHaveAttribute(
        'href',
        '/pl/app/notifications',
      );
      await expect(menu.getByRole('link')).toHaveText([
        'Kalendarz',
        'Klienci',
        'Zespół i grafik',
        'Usługi',
        'Rezerwacje online',
        'Marketing',
        'Raporty',
        'Dane salonu',
        'Produkty',
        'Zamówienia',
        'Ustawienia sklepu',
      ]);
      // Owner 01.12.2026: on a short laptop screen the sidebar scrolls to its last item and «Wyloguj».
      await page.setViewportSize({ width: viewport.width, height: 520 });
      const sidebar = page.locator('.sidebar');
      await sidebar.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await expect(menu.getByRole('link', { name: 'Ustawienia sklepu' })).toBeInViewport();
      await expect(sidebar.locator('.sidebar-foot > button.link-btn')).toBeInViewport();
      await sidebar.evaluate((el) => el.scrollTo(0, 0));
      await page.setViewportSize(viewport);
      await menu.getByRole('link', { name: 'Marketing', exact: true }).click();
      await expect(page).toHaveURL(/\/pl\/app\/happy-hours/);
      const tabs = page.locator('.section-tabs');
      await expect(tabs.getByRole('link')).toHaveText([
        'Promocje',
        'Karty podarunkowe',
        'Program lojalnościowy',
        'Lista oczekujących',
        'Opinie',
      ]);
      await tabs.getByRole('link', { name: 'Opinie' }).click();
      await expect(page).toHaveURL(/\/pl\/app\/reviews/);
      await expect(tabs.getByRole('link', { name: 'Opinie' })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await expect(menu.getByRole('link', { name: 'Marketing', exact: true })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await page.screenshot({ path: 'e2e/screenshots/nav-marketing-tabs.png' });
      await page.goto('/pl/app/shop/stock');
      await expect(page).toHaveURL(/\/pl\/app\/shop$/);
      await expect(menu.getByRole('link', { name: 'Magazyn' })).toHaveCount(0);
      await expect(tabs.getByRole('link')).toHaveText([
        'Produkty',
        'Zamówienia',
        'Ustawienia sklepu',
      ]);
      await expect(menu.getByRole('link', { name: 'Produkty', exact: true })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await page.goto('/pl/app/calendar');
      // Task Q6: the language is a compact "PL ▾" next to the wordmark at the top of the sidebar.
      const head = page.locator('.sidebar .sidebar-head');
      await expect(head.locator('.lang-menu summary')).toHaveText(/PL/);
      // "PL ▾" on one line — the wordmark next to it used to push the arrow onto a second line.
      const langBox = await head.locator('.lang-menu summary').boundingBox();
      expect(langBox?.height ?? 0).toBeLessThan(36);
      await head.getByLabel('Język: PL').click();
      await expect(head.getByRole('link', { name: 'UA' })).toBeVisible();
      await page
        .locator('.sidebar')
        .screenshot({ path: 'e2e/screenshots/q6-cabinet-menu-groups.png' });
      await head.getByLabel('Język: PL').click();
    }
    await context.close();
  }
});
