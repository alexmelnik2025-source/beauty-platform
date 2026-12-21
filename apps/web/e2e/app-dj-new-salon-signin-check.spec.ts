import { expect, test, type Page, type Locator } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { useAuditPreview } from './audit-business';
import { seedBusinessLocale } from './business-locale';
import { mockSalonCountries } from './location-countries';
import { dragStaff } from './app-so1-drag';

const preview = useAuditPreview();
const org = { id: 'org', name: 'Studio', role: 'owner' };
const locations = '**/v1/organizations/org/locations';
const tokens = { accessToken: 'access', refreshToken: 'refresh' };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });

async function target(control: Locator, name: string) {
  await expect(control).toHaveAccessibleName(name);
  const box = await control.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  expect(box?.width).toBeGreaterThanOrEqual(44);
}

async function open(page: Page, signedIn = true) {
  await seedBusinessLocale(page);
  if (signedIn)
    await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'refresh'));
  await page.route('**/v1/auth/refresh', (r) => r.fulfill({ json: tokens }));
  await page.goto(preview());
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
}

test.beforeEach(async ({ page }) => {
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
});
test.use({ isMobile: true, viewport: { width: 320, height: 844 } });

for (const locale of ['en', 'uk'] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    test('first salon survives lost replies without a second write', async ({ page }) => {
      const t = DICTIONARIES[locale];
      let companies = 0;
      const salons: unknown[] = [];
      await mockSalonCountries(page);
      await page.route('**/v1/me', (r) =>
        r.fulfill({ json: { user: { id: 'owner' }, organizations: companies ? [org] : [] } }),
      );
      await page.route('**/v1/organizations', (r) => {
        companies++;
        return r.abort();
      });
      await page.route(locations, (r) => {
        if (r.request().method() === 'GET') return r.fulfill({ json: salons });
        salons.push({ ...r.request().postDataJSON(), id: 'loc' });
        return r.abort();
      });
      await open(page);
      await button(page, t.salons.create).click();
      await field(page, t.newSalon.orgName).fill(org.name);
      await field(page, t.salon.address).fill('Rynek 1');
      await field(page, t.salon.city).fill('Warszawa');
      await field(page, t.salon.postalCode).fill('00-001');
      const create = button(page, t.newSalon.create);
      await target(create, t.newSalon.create);
      await create.click();
      await expect(page.getByRole('alert')).toHaveText(t.offline.title);
      expect(salons).toHaveLength(0);
      await create.click();
      await expect.poll(() => salons.length).toBe(1);
      await expect(create).toBeEnabled();
      await expect(page.getByRole('alert')).toHaveText(t.offline.title);
      if (locale === 'uk') await field(page, t.salon.city).fill('Łódź');
      await create.click();
      await expect(page.getByRole('tab', { name: t.navigation.calendar })).toBeVisible();
      expect(companies).toBe(1);
      expect(salons).toHaveLength(1);
    });
  });
}

test.describe('ru', () => {
  test.use({ locale: 'ru', viewport: { width: 390, height: 844 } });
  test('request another code immediately and sign out offline', async ({ page }) => {
    const t = DICTIONARIES.ru;
    const email = 'owner@example.com';
    const contacts: string[] = [];
    await page.route('**/v1/auth/code', (r) => {
      contacts.push(r.request().postDataJSON().email);
      return contacts.length === 1 ? r.abort() : r.fulfill({ json: { channel: 'email' } });
    });
    await page.route('**/v1/auth/code/verify', (r) => r.fulfill({ json: tokens }));
    await page.route('**/v1/auth/code/verify', (r) => r.abort(), { times: 1 });
    await page.route('**/v1/me', (r) =>
      r.fulfill({ json: { user: { id: 'owner' }, organizations: [] } }),
    );
    await page.route('**/v1/auth/logout', (r) => r.abort());
    await open(page, false);
    const contact = field(page, t.signIn.contact);
    await contact.fill(email);
    const send = button(page, t.signIn.sendCode);
    await target(send, t.signIn.sendCode);
    await send.click();
    await expect(page.getByRole('alert')).toContainText(t.offline.title);
    await expect(contact).toHaveValue(email);
    await send.click();
    const code = field(page, t.signIn.code);
    await code.fill('123456');
    const confirm = button(page, t.signIn.confirm);
    await confirm.click();
    await expect(page.getByRole('alert')).toContainText(t.offline.title);
    await send.click();
    await expect(code).toHaveValue('');
    expect(contacts).toEqual([email, email, email]);
    await code.fill('654321');
    await confirm.click();
    await button(page, t.signOut).click();
    await expect(contact).toHaveValue('');
    expect(
      await page.evaluate(() => localStorage.getItem('beauty.business.refreshToken')),
    ).toBeNull();
  });
});

test('saved team order survives a lost reply', async ({ page }) => {
  const t = DICTIONARIES.pl;
  const team = ['Anna', 'Basia'].map((displayName, sortOrder) => ({
    displayName,
    id: displayName,
    sortOrder,
    active: true,
  }));
  await page.route('**/v1/me', (r) =>
    r.fulfill({ json: { user: { id: 'owner' }, organizations: [org] } }),
  );
  await page.route(locations, (r) =>
    r.fulfill({
      json: [
        { id: 'loc', name: 'Studio', city: 'Warszawa', currency: 'PLN', timezone: 'Europe/Warsaw' },
      ],
    }),
  );
  const staff = locations + '/loc/staff';
  await page.route(staff, (r) => r.fulfill({ json: team }));
  await page.route(staff + '/order', (r) => {
    const ids: string[] = r.request().postDataJSON().staffIds;
    for (const member of team) member.sortOrder = ids.indexOf(member.id);
    return r.abort();
  });
  await open(page);
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await button(page, t.businessMenu.teamAndHours).click();
  await button(page, t.schedule.teamOpen).click();
  await target(button(page, 'Anna'), 'Anna');
  await dragStaff(page, 'Anna', 'Basia');
  await expect(page.getByText(t.staffProfile.orderSaved)).toBeVisible();
  await expect(page.getByRole('button', { name: /^(Anna|Basia)$/ }).first()).toHaveAccessibleName(
    'Basia',
  );
  await expect(page.getByTestId('offline-banner')).toHaveCount(0);
});

test('startup clears only the completed owner marker after an interrupted save', async ({
  page,
}) => {
  const prefix = 'beauty.business.pendingSalonOrganizations.';
  await page.addInitScript((key) => {
    localStorage.setItem(key + 'org', '1');
    localStorage.setItem(key + 'other', '1');
  }, prefix);
  await page.route('**/v1/me', (r) =>
    r.fulfill({ json: { user: { id: 'owner' }, organizations: [org] } }),
  );
  await page.route(locations, (r) =>
    r.fulfill({
      json: [
        { id: 'loc', name: 'Studio', city: 'Warszawa', currency: 'PLN', timezone: 'Europe/Warsaw' },
      ],
    }),
  );
  await open(page);
  await expect(page.getByRole('tab', { name: DICTIONARIES.pl.navigation.calendar })).toBeVisible();
  expect(
    await page.evaluate(
      (key) => [localStorage.getItem(key + 'org'), localStorage.getItem(key + 'other')],
      prefix,
    ),
  ).toEqual([null, '1']);
});
