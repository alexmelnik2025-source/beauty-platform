import { randomUUID } from 'node:crypto';
import { expect, test, type Locator } from '@playwright/test';
import { BRAND_COLORS, brandRoles, contrast } from '../lib/brand';
import { DICTIONARIES } from '../lib/i18n/locales';
import { DASHBOARD_LOCALES } from '../lib/i18n/languages';
import { waitForEmail } from './mailpit';
import { freshAddress } from './addresses';
import {
  addStaff,
  createSalon,
  json,
  layoutProblems,
  registerOwner,
  signInCabinet,
} from './web-salon';

/** The salon's brand colour (owner 02.01.2027): its page and booking only, chosen by the owner. */

const shots = process.env.BRAND_SHOTS;
const fill = (button: Locator) =>
  button.evaluate((el) => {
    const s = getComputedStyle(el);
    return [s.backgroundColor, s.color, s.borderTopColor];
  });
const BLACK = ['rgb(17, 17, 17)', 'rgb(255, 255, 255)', 'rgb(17, 17, 17)'];
const ROSE = ['rgb(167, 43, 97)', 'rgb(255, 255, 255)', 'rgb(167, 43, 97)'];

test('every preset is readable, black and unknown values change nothing', () => {
  for (const nothing of [null, undefined, '', '#111111', 'red', '#12345', 'url(x)'])
    expect(brandRoles(nothing)).toBeNull();
  for (const color of BRAND_COLORS.slice(1)) {
    const roles = brandRoles(color)!;
    expect(roles.accent).toBe(color);
    expect(contrast(roles.accent, roles.onAccent), color).toBeGreaterThanOrEqual(4.5);
    // Text and grey notes stay readable on the light tint.
    expect(contrast(roles.tint, '#111111'), color).toBeGreaterThanOrEqual(4.5);
    expect(contrast(roles.tint, '#5b5b5b'), color).toBeGreaterThanOrEqual(4.5);
    const light = ['#BBDFF9', '#F8E492', '#DFD2BA'].includes(color);
    expect(roles.onAccent).toBe(light ? '#111111' : '#ffffff');
    // Only a colour that is lost on white gets its own, darker edge.
    expect(roles.edge === color).toBe(!light);
    expect(contrast(roles.edge, '#ffffff')).toBeGreaterThanOrEqual(contrast(color, '#ffffff'));
  }
});

test('each colour has its own name in every language of the cabinet', () => {
  for (const locale of DASHBOARD_LOCALES) {
    const { brandColor, brandColors } = DICTIONARIES[locale].settings;
    expect(brandColor).toBeTruthy();
    expect(new Set(brandColors).size).toBe(BRAND_COLORS.length);
  }
  expect(DICTIONARIES.pl.settings.brandColor).toBe('Kolor marki');
});

test.describe('with the server', () => {
  test.use({ extraHTTPHeaders: freshAddress() });

  test('the owner chooses it; clients see it on the page and in the booking, nowhere else', async ({
    page,
    browser,
  }) => {
    const salon = await createSalon(page.request);
    const cut = await salon.post(`${salon.base}/services`, {
      name: 'Haircut',
      durationMinutes: 30,
      priceGrosze: 9000,
    });
    await addStaff(salon, 'Anna', [cut.id]);

    const cabinet = await signInCabinet(browser, salon);
    await cabinet.goto('/pl/app/settings');
    const card = cabinet.getByRole('region', { name: 'Kolor marki' });
    const preview = card.getByTestId('brand-preview').locator('.btn');
    const save = () => cabinet.getByRole('button', { name: 'Zapisz', exact: true });
    await expect(card.getByRole('button', { name: 'Czarny' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(await fill(preview)).toEqual(BLACK);
    // Looking at a colour and leaving it is not a change.
    await card.getByRole('button', { name: 'Żółty' }).click();
    await expect(preview).toHaveCSS('color', 'rgb(17, 17, 17)');
    expect(await fill(preview)).toEqual([
      'rgb(248, 228, 146)',
      'rgb(17, 17, 17)',
      'rgb(193, 178, 114)',
    ]);
    await card.getByRole('button', { name: 'Czarny' }).click();
    await expect(save()).toHaveCount(0);

    await card.getByRole('button', { name: 'Różowy' }).click();
    const patch = cabinet.waitForRequest((r) => r.method() === 'PATCH');
    await save().click();
    expect((await patch).postDataJSON()).toMatchObject({ brandColor: '#A72B61' });
    await expect(cabinet.getByText('Zapisano')).toBeVisible();
    expect(await fill(preview)).toEqual(ROSE);
    // The cabinet itself stays black.
    await expect(cabinet.locator('.sidebar .menu a[aria-current="page"]')).toHaveCSS(
      'background-color',
      BLACK[0]!,
    );
    expect(await layoutProblems(card)).toEqual([]);
    if (shots) await card.screenshot({ path: `${shots}/web-cabinet.png` });

    // Another setting saved later does not send the colour again.
    await cabinet.locator('#salon-description').fill('A quiet place.');
    const second = cabinet.waitForRequest((r) => r.method() === 'PATCH');
    await save().click();
    expect((await second).postDataJSON()).not.toHaveProperty('brandColor');
    await expect(cabinet.getByText('Zapisano')).toBeVisible();
    await cabinet.context().close();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/pl/b/${salon.slug}`);
    const start = page.getByRole('link', { name: DICTIONARIES.pl.booking.startBooking });
    await expect(start).toBeVisible();
    expect(await fill(start)).toEqual(ROSE);
    // Text stays black.
    await expect(page.getByRole('heading', { name: salon.name })).toHaveCSS('color', BLACK[0]!);
    if (shots) await page.screenshot({ path: `${shots}/web-salon.png` });
    await page
      .getByRole('button', { name: /Haircut/ })
      .first()
      .click();
    await page.getByRole('button', { name: /^Anna/ }).first().click();
    const day = page.locator('.day-strip button[aria-pressed="true"]');
    await expect(day).toBeVisible();
    expect(await fill(day)).toEqual(ROSE);
    await expect(day.locator('b')).toHaveCSS('color', ROSE[1]!);
    if (shots) await page.screenshot({ path: `${shots}/web-time.png` });
    await page.locator('.times button').last().click();
    const next = page.locator('form .btn--block');
    await expect(next).toBeVisible();
    expect(await fill(next)).toEqual(ROSE);
    if (shots) await page.screenshot({ path: `${shots}/web-details.png`, fullPage: true });

    // The rest of the site: black and white, also when opened from the salon's page.
    await page.goto('/pl/salons');
    const own = await page.evaluate(() =>
      ['--accent', '--accent-edge', '--on-accent', '--fog'].map((name) =>
        getComputedStyle(document.body)
          .getPropertyValue(name)
          .trim()
          // The build may write #111 for #111111.
          .replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3'),
      ),
    );
    expect(own).toEqual(['#111111', '#111111', '#ffffff', '#f4f4f4']);
    await expect(page.locator('[style*="--accent"]')).toHaveCount(0);
  });

  test('a manager changes the salon without seeing the brand colour', async ({ page, browser }) => {
    const salon = await createSalon(page.request);
    const manager = await registerOwner(page.request);
    await salon.post(`${salon.org}/invitations`, {
      email: manager.email,
      role: 'manager',
      locationIds: [salon.base.split('/').at(-1)],
    });
    const mail = await waitForEmail(manager.email, /Zaproszenie/);
    const code = /\/invite\/(\S+)/.exec(mail.text)![1]!;
    await json(
      await page.request.post(`/v1/invitations/${code}/accept`, { headers: manager.auth }),
    );
    const { version } = await salon.patch<{ version: number }>(salon.base, {
      version: 1,
      brandColor: '#086965',
    });
    const refused = await page.request.patch(salon.base, {
      headers: manager.auth,
      data: { version, brandColor: null },
    });
    expect(refused.status()).toBe(403);

    const cabinet = await signInCabinet(browser, manager);
    await cabinet.goto('/pl/app/settings');
    const description = cabinet.locator('#salon-description');
    await expect(description).toBeVisible();
    await expect(cabinet.getByText('Kolor marki')).toHaveCount(0);
    await description.fill('By the manager ' + randomUUID().slice(0, 4));
    await cabinet.getByRole('button', { name: 'Zapisz', exact: true }).click();
    await expect(cabinet.getByText('Zapisano')).toBeVisible();
    expect(await salon.get(salon.base)).toMatchObject({ brandColor: '#086965' });
    await cabinet.context().close();
  });
});
