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
 * Access levels (owner's decision 28.11.2026): Właściciel / Menedżer / Recepcja / Specjalista Pro /
 * Specjalista. The owner chooses Kasia's level in "Zespół"; Kasia's menu shows only what she may
 * use, and a page she may not use, opened by its address, quietly leads to her calendar (no
 * "no permission" text). The server checks are tested in apps/api/test/permissions.spec.ts.
 */

const PASSWORD = 'e2e-password-123';
const run = Date.now().toString(36);
const OWNER = `levels-owner-${run}@example.com`;
const KASIA = `levels-kasia-${run}@example.com`;
const KASIA_NAME = `Kasia Poziom ${run}`;

const shot = (page: Page, name: string) => page.screenshot({ path: `e2e/screenshots/${name}.png` });

async function json<T>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (res.status() === 204 ? undefined : await res.json()) as T;
}

async function verifiedUser(api: APIRequestContext, email: string, name: string) {
  await json(
    await api.post('/v1/auth/register', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, name },
    }),
  );
  const mail = await waitForEmail(email, /Potwierdź adres/);
  const token = /token=([^\s&]+)/.exec(mail.text)?.[1];
  expect(token, 'verification link').toBeTruthy();
  await json(
    await api.post('/v1/auth/verify-email', {
      headers: freshAddress(),
      data: { token: decodeURIComponent(token!) },
    }),
  );
  const login = await json<{ accessToken: string }>(
    await api.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email, password: PASSWORD, clientType: 'mobile' },
    }),
  );
  return { Authorization: `Bearer ${login.accessToken}` };
}

async function signIn(page: Page, email: string) {
  await page.goto('/pl/login');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(page).toHaveURL(/\/pl\/app\/calendar/);
}

/** The labels of the sidebar menu on a computer. */
async function menu(page: Page): Promise<string[]> {
  const links = page.locator('aside.sidebar nav.menu a');
  await expect(links.first()).toBeVisible();
  return (await links.allInnerTexts()).map((s) => s.trim());
}

/** Opening a page by its address: allowed stays, anything else ends in the calendar. */
async function expectQuietlyBack(page: Page, path: string) {
  await page.goto(`/pl/app/${path}`);
  await expect(page).toHaveURL(/\/pl\/app\/calendar/);
  await expect(page.getByText(/uprawnie/i)).toHaveCount(0);
}

/** The owner sets Kasia's level (and sections) in "Zespół" → "Dostęp i uprawnienia". */
async function setLevel(owner: Page, level: string, sections: string[] = []) {
  await owner.goto('/pl/app/team');
  await owner.getByRole('button', { name: 'Dostęp i uprawnienia' }).click();
  await owner.getByRole('button', { name: new RegExp(KASIA_NAME) }).click();
  const sheet = owner.getByRole('dialog');
  await sheet.getByLabel('Poziom dostępu').selectOption({ label: level });
  for (const section of sections) await sheet.getByLabel(section).check();
  await sheet.getByRole('button', { name: 'Zapisz' }).click();
  await expect(sheet).toBeHidden();
  await expect(owner.getByRole('button', { name: new RegExp(KASIA_NAME) })).toContainText(level);
}

test('access levels: the menu and direct addresses follow the level (28.11.2026)', async ({
  browser,
  request,
}) => {
  const owner = await verifiedUser(request, OWNER, 'Aleksander Owner');
  const org = await json<{ id: string }>(
    await request.post('/v1/organizations', { headers: owner, data: { name: `Poziomy ${run}` } }),
  );
  const location = await json<{ id: string }>(
    await request.post(`/v1/organizations/${org.id}/locations`, {
      headers: owner,
      data: {
        name: `Poziomy ${run}`,
        addressLine: 'ul. Józefa Bema 91',
        city: 'Warszawa',
        postalCode: '01-233',
      },
    }),
  );
  const base = `/v1/organizations/${org.id}/locations/${location.id}`;
  const profile = await json<{ id: string }>(
    await request.post(`${base}/staff`, { headers: owner, data: { displayName: 'Kasia' } }),
  );
  await json(
    await request.post(`/v1/organizations/${org.id}/invitations`, {
      headers: owner,
      data: { email: KASIA, role: 'staff', locationIds: [location.id], staffMemberId: profile.id },
    }),
  );
  const invitation = await waitForEmail(KASIA, /Zaproszenie/);
  const inviteToken = /\/invite\/(\S+)/.exec(invitation.text)![1]!;
  const kasia = await verifiedUser(request, KASIA, KASIA_NAME);
  await json(await request.post(`/v1/invitations/${inviteToken}/accept`, { headers: kasia }));

  const ownerContext = await browser.newContext({
    locale: 'pl-PL',
    extraHTTPHeaders: freshAddress(),
  });
  const kasiaContext = await browser.newContext({
    locale: 'pl-PL',
    extraHTTPHeaders: freshAddress(),
  });
  try {
    const ownerPage = await ownerContext.newPage();
    const page = await kasiaContext.newPage();
    await signIn(ownerPage, OWNER);
    await signIn(page, KASIA);

    // ── Specjalista (the default): own calendar only ──────────────────
    let items = await menu(page);
    expect(items).toContain('Kalendarz');
    expect(items).toContain('Mój grafik');
    for (const hidden of [
      'Klienci',
      'Usługi',
      'Produkty',
      'Magazyn',
      'Zespół i grafik',
      'Dane salonu',
    ])
      expect(items).not.toContain(hidden);
    for (const path of ['settings', 'clients', 'services', 'shop', 'team', 'reports', 'statement'])
      await expectQuietlyBack(page, path);
    await shot(page, 'access-levels-specialist');

    // ── Recepcja: everyone's calendar and the clients, no settings ────
    await setLevel(ownerPage, 'Recepcja');
    await shot(ownerPage, 'access-levels-team');
    await page.goto('/pl/app/calendar');
    items = await menu(page);
    expect(items).toContain('Klienci');
    for (const hidden of ['Usługi', 'Produkty', 'Zespół i grafik', 'Dane salonu', 'Mój grafik'])
      expect(items).not.toContain(hidden);
    await page.goto('/pl/app/clients');
    await expect(page).toHaveURL(/\/pl\/app\/clients/);
    await expect(page.getByRole('heading', { name: 'Klienci', level: 1 })).toBeVisible();
    for (const path of ['settings', 'shop', 'reports', 'statement', 'history'])
      await expectQuietlyBack(page, path);
    await shot(page, 'access-levels-reception');

    // ── Specjalista Pro with "Sklep" only ─────────────────────────────
    await setLevel(ownerPage, 'Specjalista Pro', ['Sklep: produkty, stany, dostawy']);
    await page.goto('/pl/app/calendar');
    items = await menu(page);
    // «Mój sklep» (28.11.2026): the shop's pages are under its caption.
    expect(items).toEqual(expect.arrayContaining(['Produkty', 'Ustawienia sklepu']));
    for (const hidden of ['Magazyn', 'Klienci', 'Usługi', 'Zespół i grafik', 'Dane salonu'])
      expect(items).not.toContain(hidden);
    await page.goto('/pl/app/shop');
    await expect(page).toHaveURL(/\/pl\/app\/shop$/);
    await expect(page.getByTestId('my-shop-integrations')).toHaveCount(0);
    for (const path of ['settings', 'shop/integrations', 'services', 'clients'])
      await expectQuietlyBack(page, path);
    await shot(page, 'access-levels-pro');
  } finally {
    await ownerContext.close();
    await kasiaContext.close();
  }
});
