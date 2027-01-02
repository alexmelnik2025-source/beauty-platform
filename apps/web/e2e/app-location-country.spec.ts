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
for (const locale of LOCALES)
  for (const width of [320, 390]) {
    test.describe('Salon country ' + locale + ' ' + width, () => {
      test.use({ locale, isMobile: true, viewport: { width, height: 800 } });
      test('only enabled choices, each with its own time zone, at 130% text', async ({ page }) => {
        const t = DICTIONARIES[locale];
        await installAuditSession(page, 'owner');
        await page.route('**' + salonCountriesPath, (route) =>
          route.fulfill({
            json: [
              polishMarket,
              {
                country: 'LV',
                name: 'Latvija',
                currency: 'EUR',
                timezone: 'Europe/Riga',
                postalCodePattern: '^.+$',
              },
            ],
          }),
        );
        const writes: unknown[] = [];
        await page.route('**' + auditBase, (route) => {
          if (route.request().method() !== 'PATCH') return route.fallback();
          writes.push(route.request().postDataJSON());
          return route.fulfill({
            status: 400,
            json: {
              error: {
                code: 'VALIDATION_ERROR',
                details: [{ path: 'country', message: 'disabled' }],
              },
            },
          });
        });
        await page.goto(preview());
        await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
        await page.getByRole('button', { name: t.navigation.settings, exact: true }).click();
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const section = button(t.salon.country);
        const size = () => section.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const original = await size();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        expect(await size()).toBeCloseTo(original * 1.3, 1);
        await section.click();
        const choose = button(t.salon.choiceChange + ': ' + t.salonCountry.location);
        await expectAuditTextFits(choose);
        await choose.click();
        await expect(page.getByRole('radio')).toHaveCount(2);
        const latvia = page.getByRole('radio', {
          name: countryName('LV', locale),
          exact: true,
        });
        await expectAuditTextFits(latvia);
        await latvia.click();
        await expect(page.getByLabel(t.salon.currency + ': EUR')).toBeVisible();
        await button(t.salon.save).click();
        await expect(page.getByRole('alert')).toContainText(t.salonCountry.invalid);
        // Task C59: the country brings its time zone, so phone numbers get the right dial code.
        expect(writes).toEqual([
          { version: 1, country: 'LV', currency: 'EUR', timezone: 'Europe/Riga' },
        ]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      });
    });
  }
