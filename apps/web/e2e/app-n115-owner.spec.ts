import { expect, test, type Page } from '@playwright/test';
import { weekdayName } from '../../mobile-business/src/day';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { addDays, bookingUrl } from '../../mobile-client/src/api';
import { formatDay } from '../../mobile-client/src/format';
import { freshAddress } from './addresses';
import { createRoleSalon } from './app-roles-business-fixture';
import { waitForEmail } from './mailpit';
import { DICTIONARIES as clientWords } from '../../mobile-client/src/i18n';
import { seedBusinessLocale } from './business-locale';
import { expandBusinessRow, serveApp } from './mobile-app';
import { pickDay, saveDates, setHours } from './schedule-form';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

for (const locale of ['pl', 'de'] as const)
  for (const width of [320, 390])
    for (const colorScheme of ['light', 'dark'] as const)
      test.describe(`N115 ${locale} ${width} ${colorScheme}`, () => {
        test.use({
          locale,
          viewport: { width, height: 800 },
          colorScheme,
          isMobile: true,
          hasTouch: true,
          extraHTTPHeaders: freshAddress(),
        });
        test('owner changes service prices, weekly hours, leave and holiday hours for online booking', async ({
          page,
          context,
          request,
        }) => {
          const salon = await createRoleSalon(request);
          const headers = { Authorization: 'Bearer ' + salon.ownerAccessToken };
          const locations = salon.base + '/locations';
          const response = await request.get(locations, { headers });
          await expect(response).toBeOK();
          const [site] = await response.json();
          await expect(
            await request.patch(locations + '/' + site.id, {
              headers,
              data: {
                version: site.version,
                onlineBookingEnabled: true,
                bookingTerms: 'N115 terms',
                privacyPolicy: 'N115 privacy',
              },
            }),
          ).toBeOK();

          const business = await serveApp('mobile-business');
          const client = await serveApp('mobile-client');
          try {
            const t = DICTIONARIES[locale];
            const u = t.services;
            const s = t.schedule;
            await seedBusinessLocale(page);
            await page.addInitScript(
              (token) => localStorage.setItem('beauty.business.refreshToken', token),
              (await salon.login('owner')).refreshToken,
            );
            await page.goto(business.url);
            async function fits(phone: Page) {
              expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
            }
            await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
            await button(page, u.open).click();
            await expandBusinessRow(page, 'EJ Cut');
            await button(page, u.edit + ': EJ Cut').click();
            await page.getByLabel(fill(u.price, { currency: 'zł' }), { exact: true }).fill('90');
            const price = page.getByLabel(fill(u.ownPrice, { name: 'EJ Staff', currency: 'zł' }));
            await price.fill('65,50');
            await fits(page);
            await button(page, u.save).click();
            await expect(price).toBeHidden();

            await button(page, u.back).click();
            await button(page, t.businessMenu.teamAndHours).click();
            await button(page, s.teamOpen).click();
            await button(page, 'EJ Staff').click();
            // Tomorrow already has a visit in the fixture. Use three consecutive empty days.
            const regular = addDays(salon.today, 2);
            const leave = addDays(salon.today, 3);
            const holiday = addDays(salon.today, 4);
            for (const date of [regular, leave, holiday]) {
              const weekday = new Date(date + 'T12:00Z').getUTCDay() || 7;
              await setHours(page, weekdayName(weekday, locale), '09:00', '10:30', t);
            }
            await button(page, s.saveWeek).click();
            await expect(page.getByText(s.weekSaved)).toBeVisible();
            await fits(page);
            await button(page, s.absence).click();
            await pickDay(page, leave, t);
            await saveDates(page, t).click();
            await expect(page.getByText(s.added)).toBeVisible();
            await fits(page);

            await button(page, s.absence).click();
            await page.getByRole('tab', { name: s.otherHours, exact: true }).click();
            await pickDay(page, holiday, t);
            await setHours(page, s.specialHours, '14:00', '15:00', t);
            await fits(page);
            await saveDates(page, t).click();
            await expect(page.getByText(s.specialSaved)).toBeVisible();

            const customer = await context.newPage();
            await customer.goto(bookingUrl(client.url, locale, site.slug));
            const service = button(customer, 'EJ Cut');
            await expect(service).toHaveAccessibleDescription(/65,50\s*zł/);
            await service.click();
            await fits(customer);
            const signIn = clientWords[locale].signIn;
            const email = 'n115-' + site.id + '@example.com';
            await customer.getByRole('textbox', { name: signIn.email, exact: true }).fill(email);
            await button(customer, signIn.sendCode).click();
            const mail = await waitForEmail(email, /./);
            const code = /\b\d{6}\b/.exec(mail.text)![0];
            await customer.getByRole('textbox', { name: signIn.code, exact: true }).fill(code);
            await button(customer, signIn.confirm).click();
            await expect(
              customer.getByRole('button', { name: /^EJ Colleague/ }),
            ).toHaveAccessibleName(/90\s*zł/);
            const staff = customer.getByRole('button', { name: /^EJ Staff/ });
            await expect(staff).toHaveAccessibleName(/65,50\s*zł/);
            await fits(customer);
            await staff.click();
            const day = (date: string) => button(customer, formatDay(date, locale));
            await day(regular).click();
            const slots = customer.getByRole('button', { name: /^\d\d:\d\d$/ });
            await expect(slots).toHaveText(['09:00', '09:15', '09:30', '09:45', '10:00']);
            // The booking calendar hides dates without any available slots.
            await expect(day(leave)).toHaveCount(0);
            await day(holiday).click();
            await expect(slots).toHaveText(['14:00', '14:15', '14:30']);
            await fits(customer);
          } finally {
            business.server.close();
            client.server.close();
          }
        });
      });
