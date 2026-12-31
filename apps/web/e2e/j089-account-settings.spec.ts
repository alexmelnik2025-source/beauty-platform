import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { freshAddress } from './addresses';
import { waitForEmail } from './mailpit';
import {
  createSalon,
  failFirst,
  fillSalon,
  json,
  LONG_WORD,
  problemsAtWidths,
  signInCabinet,
  tabTo,
  walkScreens,
  type WebSalon,
} from './web-salon';

/** J089: sign-up, sign-in, a forgotten password, a new salon and the settings. */
let salon: WebSalon;
let invitation = '';
/** The longest name before "@" that e-mail allows. */
const longEmail = () => `${randomUUID()}${'x'.repeat(28)}@example.com`;
test.beforeAll(async ({ request }) => {
  salon = await createSalon(request);
  const data = await fillSalon(salon);
  const places = await salon.get<{ id: string; version: number }[]>(`${salon.org}/locations`);
  await salon.patch(salon.base, {
    version: places[0]!.version,
    addressLine: `${LONG_WORD} ${'Street '.repeat(15)}1`,
    city: LONG_WORD,
    phone: '+48600700800',
    rebookReminderDays: 365,
    rebookReminderText: LONG_WORD + ' r'.repeat(200),
    bookingTerms: LONG_WORD + ' Terms of the salon.',
  });
  const email = longEmail();
  await salon.post(`${salon.org}/invitations`, {
    email,
    role: 'staff',
    locationIds: [places[0]!.id],
    staffMemberId: data.long.id,
  });
  invitation = /\/invite\/(\S+)/.exec((await waitForEmail(email, /zapros/i)).text)![1]!;
});

test('J089: the pages before signing in fit in four languages', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setExtraHTTPHeaders(freshAddress());
  expect(
    await walkScreens(page, [
      {
        name: 'j089 login',
        path: '/login',
        press: (t) => [t.auth.signIn],
        see: (t) => t.onboarding.fieldRequired,
      },
      {
        name: 'j089 login code',
        path: '/login?via=code',
        press: (t) => [t.auth.sendCode],
        see: (t) => t.onboarding.fieldRequired,
      },
      {
        name: 'j089 register',
        path: '/register',
        press: (t) => [t.auth.createAccount],
        see: (t) => t.onboarding.fieldRequired,
      },
      {
        name: 'j089 forgot',
        path: '/forgot-password',
        press: (t) => [t.auth.forgotSend],
        see: (t) => t.onboarding.fieldRequired,
      },
      {
        name: 'j089 new password',
        path: `/reset-password?token=${'a'.repeat(43)}`,
        press: (t) => [t.auth.resetSave],
        see: (t) => t.onboarding.fieldRequired,
      },
      { name: 'j089 old link', path: '/reset-password', see: (t) => t.auth.resetInvalid },
      { name: 'j089 old address link', path: '/verify-email', see: (t) => t.auth.verifyFailed },
      { name: 'j089 invitation', path: `/invite/${invitation}`, see: (t) => t.invite.title },
      { name: 'j089 old invitation', path: '/invite/none', see: (t) => t.invite.invalid },
    ]),
  ).toEqual([]);
});

test('J089: the settings and notifications fit in four languages', async ({ browser }) => {
  test.setTimeout(480_000);
  const page = await signInCabinet(browser, salon);
  expect(
    await walkScreens(page, [
      { name: 'j089 salon', path: '/app/settings?s=salon', see: (t) => t.settings.address },
      { name: 'j089 legal', path: '/app/settings?s=legal', see: (t) => t.settings.sections.legal },
      { name: 'j089 booking', path: '/app/online-booking?s=booking', see: (t) => t.settings.lead },
      {
        name: 'j089 wishes',
        path: '/app/online-booking?s=wishes',
        see: (t) => t.settings.sections.wishes,
      },
      {
        name: 'j089 rebook',
        path: '/app/online-booking?s=rebook',
        see: (t) => t.settings.rebookText,
      },
      {
        name: 'j089 share',
        path: '/app/online-booking?s=share',
        see: (t) => t.settings.sections.share,
      },
      {
        name: 'j089 notices',
        path: '/app/notifications',
        see: (t) => t.notifications.settings.title,
      },
      { name: 'j089 more', path: '/app/more', see: (t) => t.nav.services },
      { name: 'j089 new salon', path: '/app/onboarding', see: (t) => t.onboarding.orgName },
    ]),
  ).toEqual([]);
});

test('J089: from a new account to an open calendar with the keyboard on a small phone', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setExtraHTTPHeaders(freshAddress());
  await page.setViewportSize({ width: 320, height: 740 });
  const email = longEmail();
  const password = randomUUID();
  const field = (name: string) => page.locator(`main input[name="${name}"]`);
  const type = async (name: string, text: string) => {
    await tabTo(page, field(name));
    await page.keyboard.type(text);
  };

  await page.goto('/pl/register');
  await type('name', LONG_WORD);
  await type('email', email);
  await type('password', password);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Sprawdź skrzynkę' })).toBeVisible();
  expect(await problemsAtWidths(page, 'j089-mail')).toEqual([]);
  await page.setViewportSize({ width: 320, height: 740 });

  const mail = await waitForEmail(email, /Potwierdź adres/);
  await page.goto(/https?:\/\/[^\s/]+(\/\S*token=\S+)/.exec(mail.text)![1]!);
  await tabTo(page, page.getByRole('button', { name: 'Potwierdź adres e-mail' }));
  await page.keyboard.press('Enter');
  await tabTo(page, page.getByRole('link', { name: 'Zaloguj się' }));
  await page.keyboard.press('Enter');

  // The server is busy for a moment: what was typed stays, the same button signs in.
  const failed = await failFirst(page, /\/v1\/auth\/login$/);
  await type('email', email);
  await type('password', password);
  await page.keyboard.press('Enter');
  await expect(page.locator('main [role=alert]')).toBeVisible();
  expect(failed()).toBe(1);
  await expect(field('password')).toHaveValue(password);
  await field('password').press('Enter');
  await expect(page).toHaveURL(/\/app\/onboarding/);

  await type('orgName', 'Studio ' + LONG_WORD);
  await type('addressLine', 'Testowa 1');
  await type('city', 'Warszawa');
  await type('postalCode', '02-515');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/app\/calendar/);
  await expect(page.locator('main h1, main h2').first()).toBeVisible();
  expect(await problemsAtWidths(page, 'j089-first-day')).toEqual([]);
});

test('J089: a forgotten password is set again and the old one stops working', async ({
  page,
  request,
}) => {
  await page.setExtraHTTPHeaders(freshAddress());
  await page.setViewportSize({ width: 320, height: 740 });
  const owner = await createSalon(request);
  await page.goto(`/uk/forgot-password?email=${encodeURIComponent(owner.email)}`);
  await tabTo(page, page.locator('main button'));
  await page.keyboard.press('Enter');
  await expect(page.locator('main [role=status]')).toContainText(owner.email);
  const mail = await waitForEmail(owner.email, /парол/i);
  await page.goto(/https?:\/\/[^\s/]+(\/\S*token=\S+)/.exec(mail.text)![1]!);
  await expect(page).toHaveURL(/\/uk\//);
  const next = randomUUID();
  await tabTo(page, page.locator('input[name=password]'));
  await page.keyboard.type(next);
  await page.keyboard.press('Tab');
  await page.keyboard.type(next);
  await page.keyboard.press('Enter');
  await expect(page.locator('main [role=status]')).toBeVisible();
  const login = (password: string) =>
    request.post('/v1/auth/login', {
      headers: freshAddress(),
      data: { email: owner.email, password, clientType: 'mobile' },
    });
  expect((await login(owner.password)).status()).toBe(401);
  await json(await login(next));
});

test('J089: a failed list of notifications does not look like endless loading', async ({
  browser,
}) => {
  const page = await signInCabinet(browser, salon);
  await page.route(/\/v1\/.*\/notifications(\?|$)/, (route) =>
    route.fulfill({ status: 503, json: { error: { code: 'INTERNAL_ERROR' } } }),
  );
  await page.goto('/pl/app/notifications');
  await expect(page.locator('main [role=alert]').first()).toBeVisible();
  await expect(page.locator('main .spinner')).toHaveCount(0);
});
