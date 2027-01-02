import { fill } from '../../mobile-business/src/i18n';
import { openBusinessMenu } from './mobile-app';
import { expect, test, type Page, type Locator } from '@playwright/test';
import { pl as t } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  installAuditSession,
  openAuditSalon,
  expectAuditTextFits,
  useAuditPreview,
} from './audit-business';
import { seedBusinessLocale } from './business-locale';
import { mockSalonCountries } from './location-countries';

const preview = useAuditPreview();
const full = { width: 320, height: 740 };
test.use({ viewport: full, isMobile: true, locale: 'pl-PL' });
async function keyboard(page: Page, input: Locator) {
  await input.click();
  await page.setViewportSize({ ...full, height: 340 });
  await expect(input).toBeFocused();
  await expect(input).toBeInViewport({ ratio: 1 });
}

test('sign in and create a salon at 200% with the keyboard open', async ({ page }) => {
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  const press = async (name: string) => {
    const button = page.getByRole('button', { name, exact: true });
    await expectAuditTextFits(button);
    await button.click();
  };
  await seedBusinessLocale(page);
  await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
  await mockSalonCountries(page);
  await page.route('**/v1/auth/code', (r) => r.fulfill({ json: { channel: 'email' } }));
  await page.route('**/v1/auth/code/verify', (r) =>
    r.fulfill({ json: { accessToken: 'access', refreshToken: 'refresh' } }),
  );
  const org = { id: 'org', name: 'Studio', role: 'owner' };
  const salons: unknown[] = [];
  await page.route('**/v1/me', (r) =>
    r.fulfill({ json: { user: { id: 'owner' }, organizations: salons.length ? [org] : [] } }),
  );
  await page.route('**/v1/organizations', (r) => r.fulfill({ json: org }));
  await page.route('**/v1/organizations/org/locations', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: salons });
    const salon = { ...r.request().postDataJSON(), id: 'loc' };
    salons.push(salon);
    return r.fulfill({ json: salon });
  });
  await page.goto(preview());
  const contact = field(t.signIn.contact);
  const size = () => contact.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  await keyboard(page, contact);
  await contact.fill('owner@example.com');
  await press(t.signIn.sendCode);
  const code = field(t.signIn.code);
  await expect(code).toBeFocused();
  await expect(code).toBeInViewport({ ratio: 1 });
  await expectAuditTextFits(page.locator('#signin-delivery'));
  const register = page.getByRole('link', { name: t.signIn.createAccount, exact: true });
  await expectAuditTextFits(register);
  await code.fill('123456');
  expect(await code.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await press(t.signIn.confirm);
  await page.setViewportSize(full);
  await expect(page.getByText(t.salons.ownTitle, { exact: true })).toBeVisible();
  await expectAuditTextFits(page.locator('#root'));
  await press(t.salons.create);
  await field(t.newSalon.orgName).fill('Studio');
  await field(t.salon.address).fill('Rynek 1');
  await field(t.salon.city).fill('Warszawa');
  const postal = field(t.salon.postalCode);
  await keyboard(page, postal);
  await postal.fill('00-001');
  await expectAuditTextFits(page.locator('#root'));
  await page.setViewportSize(full);
  await press(t.salon.choiceChange + ': ' + t.salonCountry.location);
  const search = field(fill(t.salon.choiceSearch, { what: t.salonCountry.location }));
  await keyboard(page, search);
  await search.fill('Pol');
  const option = page.getByRole('radio', { name: /Polska/ });
  await expectAuditTextFits(option);
  await option.click();
  await page.setViewportSize(full);
  await press(t.newSalon.create);
  await expect(page.getByRole('tab', { name: t.navigation.calendar })).toBeVisible();
});

test('edit guard limits at 200% with the keyboard open', async ({ page }) => {
  await installAuditSession(page, 'owner');
  const path = '**' + auditBase + '/cancellation-guard';
  await page.route(path + '/clients', (r) => r.fulfill({ json: { currency: 'PLN', items: [] } }));
  await page.route(path, (r) =>
    r.fulfill({
      json: {
        enabled: true,
        maxNoShows: 2,
        maxChanges: 3,
        windowHours: 720,
        lateCancelMinutes: null,
        action: 'approval',
        version: 1,
      },
    }),
  );
  await openAuditSalon(page, preview());
  await openBusinessMenu(page, t.guard.open);
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  await page.getByRole('button', { name: t.guard.rulesChange, exact: true }).click();
  const count = page.getByRole('textbox', { name: t.guard.noShows, exact: true });
  await keyboard(page, count);
  await count.fill('7');
  await expectAuditTextFits(page.locator('#root'));
  const save = page.getByRole('button', { name: t.guard.rulesSave, exact: true });
  await save.click();
  await expect(count).toBeHidden();
});
