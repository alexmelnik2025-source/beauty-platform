import { expect, test, type Page } from '@playwright/test';
import { fill } from '../../mobile-business/src/i18n';
import { pl } from '../../mobile-business/src/locales/pl';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  scaleAuditText,
} from './audit-business';
import { openBusinessMenu, serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.use({ viewport: { width: 320, height: 740 }, isMobile: true });
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const reply = (page: Page, path: string, json: unknown) =>
  page.route('**' + path, (route) => route.fulfill({ json }));

test('same-name salons have distinct details and independent setup steps at 130% text', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const locations = '/v1/organizations/org/locations';
  const name = 'Studio na Starym Mieście';
  await reply(page, locations, [
    { id: 'loc', name, city: 'Kraków', currency: 'PLN' },
    { id: 'second', name, city: 'Gdańsk', currency: 'PLN' },
  ]);
  const second = locations + '/second';
  await reply(page, second, {
    bookingTerms: 'Regulamin',
    privacyPolicy: '  ',
    onlineBookingEnabled: false,
  });
  await reply(page, second + '/services', [{ id: 's1', active: true }]);
  await reply(page, second + '/staff', []);
  await reply(page, auditBase + '/services', []);
  await page.goto(app.url);
  await scaleAuditText(page, page.getByRole('heading', { name: pl.salons.title }));
  const choice = (city: string) => button(page, name).filter({ hasText: city });
  for (const city of ['Kraków', 'Gdańsk']) {
    await expect(choice(city)).toHaveAccessibleDescription(
      'Studio DR · ' + city + ' · ' + pl.salons.role.owner,
    );
  }
  await expectAuditTextFits(choice('Kraków'));
  await choice('Kraków').click();

  const card = page.getByRole('group', { name: pl.setup.title });
  const title = card.getByRole('heading', { name: pl.setup.title });
  const more = card.getByRole('button', { name: pl.navigation.more + ': ' + pl.setup.title });
  await expect(title).toHaveAccessibleDescription(fill(pl.setup.lead, { n: '5' }));
  await more.click();
  await expect(card.getByRole('checkbox')).toHaveCount(0);
  // "More", five steps and "Close".
  await expect(card.getByRole('button')).toHaveCount(7);
  await expect(card.getByRole('button', { name: pl.visit.close })).toHaveCount(1);

  await openBusinessMenu(page, pl.changeSalon);
  await choice('Gdańsk').click();
  await expect(title).toHaveAccessibleDescription(fill(pl.setup.lead, { n: '4' }));
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await expect(
    card.getByRole('checkbox', {
      name: '1. ' + pl.setup.steps.services + ' — ' + pl.setup.doneLabel,
    }),
  ).toBeChecked();
  const legal = card.getByRole('button', {
    name: pl.setup.go + ': ' + pl.setup.steps.legal + ' — ' + pl.setup.todoLabel,
  });
  await expectAuditTextFits(legal);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await openBusinessMenu(page, pl.changeSalon);
  await choice('Kraków').click();
  await expect(title).toHaveAccessibleDescription(fill(pl.setup.lead, { n: '5' }));
});

const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });

test('after restart only the owner resumes the saved company and a double press creates one salon', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const company = { id: 'ia-company', name: 'Firma IA', role: 'owner' };
  const path = '/v1/organizations/' + company.id + '/locations';
  const address = 'Rynek 12';
  const city = 'Łódź';
  let account = 'owner';
  let companies = 0;
  let locations = 0;
  let created = false;
  await page.route('**/v1/me', (route) =>
    route.fulfill({
      json: {
        user: { id: account },
        organizations: companies
          ? [{ ...company, role: account === 'owner' ? 'owner' : 'staff' }]
          : [],
      },
    }),
  );
  await page.route('**/v1/organizations', (route) => {
    companies++;
    return route.fulfill({ status: 201, json: company });
  });
  const posted: unknown[] = [];
  await page.route('**' + path, (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({
        json: created ? [{ id: 'first', name: company.name, city, currency: 'PLN' }] : [],
      });
    locations++;
    posted.push(route.request().postDataJSON());
    if (locations === 1) return route.abort('connectionreset');
    if (locations === 2)
      return route.fulfill({
        status: 400,
        json: {
          error: {
            code: 'VALIDATION_ERROR',
            details: [{ path: 'postalCode', message: 'invalid' }],
          },
        },
      });
    created = true;
    return route.fulfill({ status: 201, json: { id: 'first' } });
  });

  await page.goto(app.url);
  await button(page, pl.salons.create).click();
  const org = field(page, pl.newSalon.orgName);
  const street = field(page, pl.salon.address);
  const town = field(page, pl.salon.city);
  const postal = field(page, pl.salon.postalCode);
  const submit = button(page, pl.newSalon.create);
  await scaleAuditText(page, page.getByRole('heading', { name: pl.newSalon.title }));
  await org.fill(company.name);
  await street.fill(address);
  await town.fill(city);
  await postal.fill('9-0001');
  await submit.click();
  await expect(postal).toBeFocused();
  await expect(postal).toHaveAccessibleDescription('! ' + pl.newSalon.badPostalCodePl);
  await expectAuditTextFits(page.getByRole('alert'));
  expect(companies).toBe(0);
  await postal.fill('90001');
  await submit.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(street).toHaveValue(address);
  expect([companies, locations]).toEqual([1, 1]);

  account = 'staff';
  await page.reload();
  await button(page, pl.salons.create).click();
  await expect(org).toHaveValue('');
  await expect(org).toBeEditable();
  await expect(street).toHaveValue('');

  account = 'owner';
  await page.reload();
  await expect(button(page, pl.salons.create)).toBeVisible();
  await page.route('**/v1/me', (route) => route.abort('connectionreset'), { times: 1 });
  await button(page, pl.salons.create).click();
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await page.getByRole('button', { name: pl.offline.retry, exact: true }).click();
  await expect(org).toHaveValue(company.name);
  await expect(org).not.toBeEditable();
  await expect(street).toHaveValue('');
  await street.fill(address);
  await town.fill(city);
  await postal.fill('90001');
  await submit.click();
  await expect(postal).toHaveAttribute('aria-invalid', 'true');
  await expect(postal).toBeFocused();
  await expect(postal).toHaveAccessibleDescription('! ' + pl.newSalon.badPostalCodePl);
  await postal.fill('90002');
  await submit.click();
  await expect(page.getByRole('tab', { name: pl.navigation.calendar })).toBeVisible();
  expect(companies).toBe(1);
  expect(posted).toEqual(
    ['90-001', '90-001', '90-002'].map((postalCode) => ({
      name: company.name,
      addressLine: address,
      city,
      postalCode,
      country: 'PL',
      timezone: 'Europe/Warsaw',
      currency: 'PLN',
      defaultLocale: 'pl',
    })),
  );
});

test('salon contact errors identify the edited field and a fresh session reads the saved address', async ({
  page,
}) => {
  await installAuditSession(page, 'owner');
  const openDetails = async () => {
    await openBusinessMenu(page, pl.navigation.settings);
    await button(page, pl.navigation.salonDetails).click();
  };
  await page.goto(app.url);
  await openDetails();
  const address = field(page, pl.salon.address);
  const phone = field(page, pl.salon.phone);
  await address.fill('Rynek 12');
  await phone.fill('123x');
  await button(page, pl.salon.save).click();
  await expect(phone).toBeFocused();
  await expect(phone).toHaveAccessibleDescription('! ' + pl.salon.badPhone);
  await phone.fill('500 600 700');
  await expect(phone).toHaveAttribute('aria-invalid', 'false');
  await page.route('**' + auditBase, (route) =>
    route.request().method() === 'PATCH' ? route.abort('connectionreset') : route.fallback(),
  );
  const write = page.waitForRequest(
    (request) => request.method() === 'PATCH' && new URL(request.url()).pathname === auditBase,
  );
  await button(page, pl.salon.save).click();
  expect((await write).postDataJSON()).toEqual({
    addressLine: 'Rynek 12',
    phone: '+48500600700',
    version: 1,
  });
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(pl.offline.title);
  await expect(address).toHaveValue('Rynek 12');
  await page.reload();
  await openDetails();
  await expect(address).toHaveValue('Rynek 1');
  await expect(phone).toHaveValue('');
});
