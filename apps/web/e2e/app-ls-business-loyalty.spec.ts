import { loyaltyWords } from '../../mobile-business/src/loyaltyWords';
import { seedBusinessLocale } from './business-locale';
import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, fill, type Dictionary } from '../../mobile-business/src/i18n';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-business');
});
test.afterAll(() => app?.server.close());
test.use({ isMobile: true });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function open(
  page: Page,
  t: Dictionary,
  services: { id: string; name: string; active: boolean }[] = [],
) {
  const org = '**/v1/organizations/ls';
  const location = org + '/locations/salon';
  const writes: Record<string, unknown>[] = [];
  let program = { enabled: false, cashbackPercent: 5, version: 1, earnRules: [] };
  const reply = (path: string, json: unknown) =>
    page.route(path, (route) => route.fulfill({ json }));
  await seedBusinessLocale(page);
  await page.addInitScript(() => localStorage.setItem('beauty.business.refreshToken', 'session'));
  await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
  await reply('**/v1/auth/refresh', { accessToken: 'access', refreshToken: 'session' });
  await reply('**/v1/me', {
    user: { id: 'manager' },
    organizations: [{ id: 'ls', role: 'manager', name: 'Studio' }],
  });
  await reply(org + '/locations', [
    { id: 'salon', name: 'Studio', currency: 'PLN', timezone: 'Europe/Warsaw' },
  ]);
  await reply(location + '/services', services);
  await reply(location + '/products', { products: [] });
  await reply(location + '/staff', []);
  await reply(org + '/loyalty/transactions?*', []);
  await reply(org + '/loyalty/bonus-rules', { rules: [] });
  await reply(org + '/loyalty/tiers', { basis: 'visits', periodDays: 365, tiers: [] });
  await page.route(org + '/loyalty/program', async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (writes.length === 1) return route.abort('internetdisconnected');
      program = { ...program, ...body, version: program.version + 1 };
    }
    await route.fulfill({ json: program });
  });
  await page.goto(app.url);
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await button(page, t.loyalty.open).click();
  await expect(page.getByText(t.loyalty.noHistory, { exact: true })).toBeVisible();
  return writes;
}

async function advanced(page: Page, l: Dictionary['loyalty'], locale: keyof typeof loyaltyWords) {
  const w = loyaltyWords[locale];
  await expect(page.getByText(l.noServices, { exact: true })).toBeVisible();
  for (const [title, empty] of [
    [l.tiers, l.tiersNone],
    [w.promos, l.bonusNone],
  ] as const) {
    await button(page, title).click();
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await expect(page.getByText(empty, { exact: true })).toBeVisible();
    await button(page, '‹ ' + l.title).click();
  }
}
for (const width of [320, 1280]) {
  test.describe('Polish ' + width, () => {
    test.use({ locale: 'pl-PL', viewport: { width, height: 860 } });
    test('validates cashback, retries the same settings, and switches off again', async ({
      page,
    }) => {
      const t = DICTIONARIES.pl;
      const l = t.loyalty;
      const writes = await open(page, t);
      const heading = page.getByRole('heading', { name: l.title, exact: true });
      const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const original = await size();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await size()).toBeCloseTo(original * 1.3, 1);
      await button(page, loyaltyWords.pl.cap).click();
      const rate = page.getByLabel(l.cashback, { exact: true });
      const save = button(page, l.rulesSave);
      for (const value of ['100', '', '1,5', '1.5']) {
        await rate.fill(value);
        await save.click();
        await expect(rate).toHaveAccessibleDescription(
          '! ' + fill(l.numberRange, { min: '0', max: '50' }),
        );
      }
      await page.getByRole('switch', { name: l.off }).click();
      await expect(rate).toHaveAttribute('aria-invalid', 'true');
      expect(writes).toHaveLength(0);
      await rate.fill('0');
      await page.getByLabel(l.spendCap, { exact: true }).fill('100');
      await save.click();
      await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(
        t.offline.title,
      );
      await expect(rate).toHaveValue('0');
      await expect(page.getByRole('switch', { name: l.on })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await save.evaluate((el: HTMLElement) => {
        el.click();
        el.click();
      });
      await expect(page.getByRole('status')).toHaveText(l.rulesSaved);
      expect(writes).toHaveLength(2);
      expect(writes[1]).toEqual(writes[0]);
      expect(writes[1]).toMatchObject({ enabled: true, cashbackPercent: 0, spendPercent: 100 });
      await page.getByRole('switch', { name: l.on }).click();
      await button(page, loyaltyWords.pl.cap).click();
      await rate.fill('50');
      await save.click();
      await expect(page.getByRole('status')).toHaveText(l.rulesSaved);
      expect(writes[2]).toMatchObject({ enabled: false, cashbackPercent: 50, version: 2 });
      await advanced(page, l, 'pl');
      await button(page, loyaltyWords.pl.cap).click();
      await expect(page.getByText(/pieczątk/i)).toHaveCount(0);
      for (const control of [
        rate,
        save,
        page.getByRole('switch', { name: l.off }),
        button(page, loyaltyWords.pl.promos),
        button(page, l.tiers),
      ]) {
        const box = (await control.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
    });
  });
}

test.describe('advanced editors', () => {
  test.use({ locale: 'pl-PL', viewport: { width: 320, height: 860 } });
  test('saves service, bonus and tier rules after correcting the marked fields', async ({
    page,
  }) => {
    const t = DICTIONARIES.pl;
    const l = t.loyalty;
    const service = { id: 'cut', name: 'Strzyżenie', active: true };
    await open(page, t, [service]);
    const w = loyaltyWords.pl;
    const requests: Record<string, unknown>[] = [];
    await page.route('**/loyalty/earn-rules', (route) => {
      requests.push(route.request().postDataJSON());
      return route.fulfill({
        json: {
          version: 2,
          enabled: false,
          earnRules: [
            { serviceId: 'cut', serviceName: service.name, locationId: 'salon', points: 10 },
          ],
        },
      });
    });
    await button(page, w.newGroup).click();
    await page.getByRole('checkbox', { name: service.name }).click();
    const earn = page.getByLabel(w.rate, { exact: true });
    await earn.fill('1 0');
    await button(page, 'Zapisz · 1 usługa').click();
    await expect(earn).toHaveAttribute('aria-invalid', 'true');
    await earn.fill('10');
    await button(page, 'Zapisz · 1 usługa').click();
    await expect(page.getByText(l.earnSaved)).toBeVisible();
    expect(requests).toEqual([{ rules: [{ serviceId: 'cut', points: 10 }] }]);

    await button(page, w.promos).click();
    await expect(page.getByText(l.bonusNone)).toBeVisible();
    await button(page, l.bonusChange).click();
    await button(page, l.bonusAdd).click();
    await button(page, l.bonusSave).click();
    const bonus = page.getByLabel(fill(l.bonusName, { n: '1' }));
    await expect(bonus).toHaveAttribute('aria-invalid', 'true');
    await bonus.fill('Wtorek');
    const tuesday = button(page, 'wt.');
    const box = (await tuesday.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    await tuesday.click();
    await page.route('**/loyalty/bonus-rules', (route) => {
      const body = route.request().postDataJSON();
      requests.push(body);
      return route.fulfill({ json: { rules: [{ ...body.rules[0], id: 'bonus', staff: [] }] } });
    });
    await button(page, l.bonusSave).click();
    await expect(page.getByText(l.bonusSaved)).toBeVisible();
    expect(requests[1]).toMatchObject({
      rules: [{ name: 'Wtorek', weekdays: [2], multiplier: 2 }],
    });

    await button(page, '‹ ' + l.title).click();
    await button(page, l.tiers).click();
    await expect(page.getByText(l.tiersNone)).toBeVisible();
    await button(page, l.tierAdd).click();
    await button(page, l.tiersSave).click();
    const name = page.getByLabel(fill(l.tierName, { n: '1' }), { exact: true });
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await name.fill('Gold');
    await page.getByLabel(fill(l.tierThresholdVisits, { n: '1' })).fill('5');
    await page.route('**/loyalty/tiers', (route) => {
      const body = route.request().postDataJSON();
      requests.push(body);
      return route.fulfill({ json: { ...body, tiers: [{ ...body.tiers[0], id: 'gold' }] } });
    });
    await button(page, l.tiersSave).click();
    await expect(page.getByText(l.tiersSaved)).toBeVisible();
    expect(requests[2]).toMatchObject({ tiers: [{ name: 'Gold', threshold: 5 }] });
  });
});

for (const locale of ['en', 'uk', 'ru'] as const) {
  test.describe(locale, () => {
    test.use({ locale });
    test('shows translated loyalty controls and empty states', async ({ page }) => {
      const t = DICTIONARIES[locale];
      await open(page, t);
      await button(page, loyaltyWords[locale].cap).click();
      await expect(page.getByLabel(t.loyalty.cashback, { exact: true })).toBeVisible();
      await advanced(page, t.loyalty, locale);
      await expect(page.locator('body')).not.toContainText(/\bloyalty\.[a-zA-Z]+/);
    });
  });
}
