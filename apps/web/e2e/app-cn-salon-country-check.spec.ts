import { expect, test } from '@playwright/test';
import { countryName } from '../../mobile-business/src/country';
import { DICTIONARIES, LOCALES } from '../../mobile-business/src/i18n';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';
import { polishMarket, salonCountriesPath } from './location-countries';

const preview = useAuditPreview();
test.use({ locale: 'pl', isMobile: true, viewport: { width: 320, height: 800 } });
const germany = {
  country: 'DE',
  name: 'Deutschland',
  timezone: 'Europe/Berlin',
  currency: 'EUR',
  postalCodePattern: '^[0-9]{5}$',
};
const currencyError = {
  status: 400,
  json: {
    error: { code: 'VALIDATION_ERROR', details: [{ path: 'currency', message: 'disabled' }] },
  },
};

for (const locale of LOCALES)
  for (const width of [320, 390]) {
    test.describe('CN ' + locale + ' ' + width, () => {
      test.use({ locale, isMobile: true, viewport: { width, height: 800 } });
      const t = DICTIONARIES[locale];
      // The app names a country in its own language, whatever the server calls it.
      const poland = countryName(polishMarket.country, locale);
      const german = countryName(germany.country, locale);
      test.beforeEach(async ({ page }) => {
        await installAuditSession(page, 'owner');
        await page.route('**' + salonCountriesPath, (route) =>
          route.fulfill({ json: [polishMarket, germany] }),
        );
      });
      test('retry without losing the address or duplicating the company', async ({ page }) => {
        let companies = 0;
        await page.route('**/v1/me', (route) =>
          route.fulfill({
            json: {
              user: {
                id: 'user',
                name: 'Anna',
                email: 'audit@example.com',
                locale,
                emailVerified: true,
              },
              organizations: companies ? [{ id: 'org', name: 'Studio', role: 'owner' }] : [],
              isPlatformAdmin: false,
            },
          }),
        );
        await page.route(
          '**' + salonCountriesPath,
          (route) => route.fulfill({ status: 503, json: {} }),
          { times: 1 },
        );
        const writes: unknown[] = [];
        await page.route('**/v1/organizations', (route) => {
          companies++;
          return route.fulfill({ json: { id: 'org', name: 'Studio' } });
        });
        await page.route('**/v1/organizations/org/locations', (route) => {
          if (route.request().method() === 'GET') return route.fulfill({ json: [] });
          writes.push(route.request().postDataJSON());
          if (writes.length === 1) return route.abort();
          return route.fulfill(currencyError);
        });
        await page.goto(preview());
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const field = (name: string) => page.getByRole('textbox', { name, exact: true });
        const start = button(t.salons.create);
        const size = () => start.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const before = await size();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        expect(await size()).toBeCloseTo(before * 1.3, 1);
        await start.click();
        await field(t.newSalon.orgName).fill('Studio');
        await field(t.salon.address).fill('Ring 1');
        await field(t.salon.city).fill('Berlin');
        await field(t.salon.postalCode).fill('00-001');
        await expect(page.getByText(t.error.network, { exact: true })).toBeVisible();
        await expectAuditTextFits(button(t.retry));
        await button(t.retry).click();
        const choose = async (label: string, name: string) => {
          await button(t.salon.choiceChange + ': ' + label).click();
          await page.getByRole('radio', { name, exact: true }).click();
        };
        await choose(t.salonCountry.company, poland);
        await choose(t.salonCountry.location, poland);
        await choose(t.salonCountry.location, german);
        await expect(page.getByLabel(t.salon.currency + ': EUR')).toBeVisible();
        const create = button(t.newSalon.create);
        await create.click();
        await expect(field(t.salon.postalCode)).toHaveAttribute('aria-invalid', 'true');
        expect(companies).toBe(0);
        await field(t.salon.postalCode).fill('10115');
        await create.click();
        await expect(page.getByText(t.offline.title, { exact: true })).toBeVisible();
        await page.route('**' + salonCountriesPath, (route) =>
          route.fulfill({ json: [polishMarket] }),
        );
        await create.click();
        const country = button(t.salon.choiceChange + ': ' + t.salonCountry.location);
        await expect(country).toHaveAccessibleDescription('! ' + t.salonCountry.invalid);
        await expect(
          page.getByLabel(t.salonCountry.location + ': ' + t.salonCountry.choose, { exact: true }),
        ).toBeVisible();
        await create.click();
        await expect(field(t.salon.address)).toHaveValue('Ring 1');
        expect(companies).toBe(1);
        const body = {
          name: 'Studio',
          country: 'DE',
          timezone: 'Europe/Berlin',
          currency: 'EUR',
          addressLine: 'Ring 1',
          city: 'Berlin',
          postalCode: '10115',
          defaultLocale: locale,
        };
        expect(writes).toEqual([body, body]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      });
      test('recheck the stored postal code when changing country', async ({ page }) => {
        const writes: unknown[] = [];
        await page.route('**' + auditBase, (route) => {
          if (route.request().method() !== 'PATCH') return route.fallback();
          writes.push(route.request().postDataJSON());
          return route.fulfill(currencyError);
        });
        await page.goto(preview());
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
        await button(t.navigation.settings).click();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        await button(t.salon.country).click();
        await button(t.salon.choiceChange + ': ' + t.salonCountry.location).click();
        await page.getByRole('radio', { name: german, exact: true }).click();
        await button(t.salon.save).click();
        const postal = page.getByRole('textbox', { name: t.salon.postalCode, exact: true });
        await expect(postal).toHaveValue('00-001');
        await expect(page.getByRole('alert')).toContainText(t.salon.badPostalCode);
        expect(writes).toEqual([]);
        await postal.fill('10115');
        await button(t.salon.save).click();
        await expect(page.getByRole('alert')).toContainText(t.salonCountry.invalid);
        expect(writes).toEqual([
          {
            version: 1,
            country: 'DE',
            currency: 'EUR',
            postalCode: '10115',
            timezone: 'Europe/Berlin',
          },
        ]);
      });
    });
  }

test('a late response cannot restore a disabled country from a saved draft', async ({ page }) => {
  const t = DICTIONARIES.pl;
  await installAuditSession(page, 'owner');
  await page.addInitScript(() =>
    localStorage.setItem(
      'beauty.business.drafts.v1.4-user.3-org.3-loc.salon.settings.loc',
      JSON.stringify({ value: { country: 'DE', currency: 'EUR', addressLine: 'Ring 2' } }),
    ),
  );
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let reads = 0;
  await page.route('**' + salonCountriesPath, async (route) => {
    const attempt = ++reads;
    if (attempt === 1) return route.fulfill({ status: 503, json: {} });
    if (attempt === 2) await gate;
    return route.fulfill({ json: attempt === 2 ? [germany] : [polishMarket] });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto(preview());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await button(t.navigation.settings).click();
  await button(t.salon.country).click();
  await button(t.retry).click();
  await expect.poll(() => reads).toBe(2);
  await button('‹ ' + t.navigation.settings).click();
  await button(t.settings.dontSave).click();
  await button(t.salon.country).click();
  await expect.poll(() => reads).toBe(3);
  const late = page.waitForEvent('requestfinished', (req) =>
    req.url().endsWith(salonCountriesPath),
  );
  release();
  await late;
  await button(t.salon.choiceChange + ': ' + t.salonCountry.location).click();
  await expect(page.getByRole('radio')).toHaveCount(1);
  await page.getByRole('radio', { name: 'Polska' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(button(t.salon.save)).toHaveCount(0);
});
