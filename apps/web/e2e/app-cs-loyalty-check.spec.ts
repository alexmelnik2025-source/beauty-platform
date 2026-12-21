import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { loyaltyWords } from '../../mobile-business/src/loyaltyWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const path = '**/v1/organizations/org/loyalty/';
const program = {
  enabled: true,
  version: 1,
  cashbackPercent: 5,
  earnRules: [],
  spendProductIds: ['p'],
};
const tiers = { basis: 'visits', periodDays: 365, tiers: [] };
const conflict = { status: 409, json: { error: { code: 'VERSION_CONFLICT' } } };
const failure = { status: 503, json: { error: { code: 'UNAVAILABLE' } } };

async function setup(page: Page) {
  await installAuditSession(page, 'owner');
  const reply = (url: string, json: unknown) => page.route(url, (r) => r.fulfill({ json }));
  await reply('**' + auditBase + '/services', [{ id: 'cut', name: 'Cut', active: true }]);
  await reply('**' + auditBase + '/products', { products: [{ id: 'p', name: 'Serum' }] });
  await reply(path + 'program', program);
  await reply(path + 'transactions?*', []);
  await reply(path + 'tiers', tiers);
  await reply(path + 'bonus-rules', { rules: [] });
}
async function expectOfflineSave(page: Page, title: string) {
  await expect(page.getByText(title, { exact: true })).toHaveCount(2);
  await expect(page.getByRole('alert').filter({ hasText: title })).toHaveCount(1);
  await expect(page.getByTestId('offline-banner').getByRole('alert')).toHaveText(title);
}

async function twice(control: Locator) {
  await control.evaluate((node: HTMLElement) => {
    node.click();
    node.click();
  });
}
for (const locale of ['pl', 'en', 'uk', 'ru'] as const) {
  const t = DICTIONARIES[locale],
    l = t.loyalty,
    w = loyaltyWords[locale];
  for (const width of [320, 390]) {
    test.describe('CS ' + locale + ' ' + width, () => {
      test.use({
        isMobile: true,
        locale: { pl: 'pl-PL', en: 'en-GB', uk: 'uk-UA', ru: 'ru-RU' }[locale],
        viewport: { width, height: 844 },
      });
      test('isolates failed reads and retries edits on fresh data at 130%', async ({ page }) => {
        await setup(page);
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const writes: unknown[] = [];
        let reads = 0,
          history = 0,
          products = 0;
        await page.route(path + 'transactions?*', (r) =>
          ++history === 1 ? r.fulfill(failure) : r.fallback(),
        );
        await page.route('**' + auditBase + '/products', (r) =>
          ++products === 1 ? r.fulfill(failure) : r.fallback(),
        );
        await page.route(path + 'program', (r) => {
          if (r.request().method() === 'GET')
            return r.fulfill({
              json: { ...program, version: ++reads, spendPercent: reads === 1 ? 30 : 42 },
            });
          const body = r.request().postDataJSON();
          writes.push(body);
          if (writes.length === 1) return r.abort('internetdisconnected');
          if (writes.length === 2) return r.fulfill(conflict);
          return r.fulfill({ json: { ...program, ...body, version: 3 } });
        });
        await openAuditSalon(page, preview());
        await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
        await button(l.open).click();
        const title = page.getByRole('heading', { name: l.title, exact: true });
        const size = () => title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const normal = await size();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        expect(await size()).toBeCloseTo(normal * 1.3, 1);
        const refresh = (name: string) => button(t.day.refresh + ' · ' + name);
        await expectAuditTextFits(refresh(t.products.title));
        await expectAuditTextFits(refresh(l.history));
        await expect(button(t.products.title)).toHaveCount(0);
        await expect(page.getByText(l.noHistory)).toHaveCount(0);
        await button(t.services.title).click();
        await expect(page.getByRole('switch', { name: w.allow })).toBeChecked();
        await expect(button(t.products.title + ' · 0')).toHaveCount(0);
        await button(l.cancel).click();
        await page.getByRole('switch', { name: l.on }).click();
        const save = button(l.rulesSave);
        await twice(save);
        await expectOfflineSave(page, t.offline.title);
        expect(writes).toHaveLength(1);
        await twice(save);
        await expectAuditTextFits(page.getByText(l.conflict, { exact: true }));
        await expect(page.getByRole('switch', { name: l.off })).not.toBeChecked();
        await twice(save);
        await expect(page.getByRole('status')).toHaveText(l.rulesSaved);
        expect(writes).toHaveLength(3);
        expect(writes[2]).toMatchObject({
          version: 2,
          enabled: false,
          spendProductIds: ['p'],
          spendPercent: 42,
        });
        await twice(refresh(l.history));
        await expect(page.getByText(l.noHistory)).toBeVisible();
        expect(products).toBe(1);
        await twice(refresh(t.products.title));
        await button(t.products.title).click();
        await expect(page.getByRole('checkbox', { name: 'Serum' })).toBeChecked();
        await button(l.cancel).click();
        expect({ history, products, reads }).toEqual({ history: 2, products: 2, reads: 2 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      });
    });
  }
}

test.describe('CS list conflicts', () => {
  test.use({ isMobile: true, locale: 'pl-PL', viewport: { width: 320, height: 844 } });
  const l = DICTIONARIES.pl.loyalty;
  for (const section of ['tiers', 'bonus-rules'] as const) {
    test(section + ' keeps the draft and includes concurrent additions', async ({ page }) => {
      await setup(page);
      const levels = section === 'tiers';
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      let reads = 0;
      const writes: unknown[] = [];
      const other = { id: 'remote', name: 'Silver' };
      const current = levels
        ? { ...tiers, tiers: [{ ...other, discountPercent: 3, threshold: 3 }] }
        : {
            rules: [
              {
                ...other,
                staff: [],
                weekdays: [],
                withinDays: null,
                multiplier: 3,
                extraPoints: 0,
              },
            ],
          };
      await page.route(path + section, (r) => {
        if (r.request().method() === 'GET')
          return ++reads === 1 ? r.fallback() : r.fulfill({ json: current });
        writes.push(r.request().postDataJSON());
        if (levels && writes.length === 1) return r.abort('internetdisconnected');
        if (writes.length === (levels ? 2 : 1)) return r.fulfill(conflict);
        return r.fulfill({ json: current });
      });
      await openAuditSalon(page, preview());
      await page.getByRole('tab', { name: DICTIONARIES.pl.navigation.more, exact: true }).click();
      await button(l.open).click();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      await button(levels ? l.tiers : loyaltyWords.pl.promos).click();
      if (levels) await page.getByLabel(l.tierPeriod, { exact: true }).fill('120');
      else {
        await button(loyaltyWords.pl.custom).click();
        await page.getByLabel(fill(l.bonusName, { n: '1' }), { exact: true }).fill('Gold');
      }
      const save = button(levels ? l.tiersSave : l.bonusSave);
      if (levels) {
        await twice(save);
        await expectOfflineSave(page, DICTIONARIES.pl.offline.title);
        expect(writes).toHaveLength(1);
      }
      await twice(save);
      await expectAuditTextFits(page.getByText(l.conflict, { exact: true }));
      if (levels) await expect(page.getByLabel(l.tierPeriod, { exact: true })).toHaveValue('120');
      else
        await expect(page.getByLabel(fill(l.bonusName, { n: '2' }), { exact: true })).toHaveValue(
          'Gold',
        );
      await twice(save);
      await expect(page.getByRole('status')).toHaveText(levels ? l.tiersSaved : l.bonusSaved);
      expect(reads).toBe(2);
      expect(writes).toHaveLength(levels ? 3 : 2);
      expect(writes.at(-1)).toMatchObject(
        levels
          ? { periodDays: 120, tiers: [{ name: 'Silver' }] }
          : { rules: [{ name: 'Silver' }, { name: 'Gold' }] },
      );
    });
  }
});

test('catalog offline leaves the rules usable and tier drafts scoped to this salon', async ({
  page,
}) => {
  const t = DICTIONARIES.pl,
    l = t.loyalty;
  await setup(page);
  const prefix = 'beauty.business.drafts.v1.4-user.3-org.3-loc.loyaltyTiers.form';
  await page.addInitScript((key) => {
    for (const suffix of ['', '.other.loc', '.org.other']) {
      localStorage.setItem(key + suffix, JSON.stringify({ value: { rows: {}, period: '999' } }));
    }
  }, prefix);
  let reads = 0;
  await page.route('**' + auditBase + '/products', (r) =>
    ++reads === 1 ? r.abort('internetdisconnected') : r.fallback(),
  );
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await openAuditSalon(page, preview());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await button(l.open).click();
  await expect(page.getByTestId('offline-banner')).toBeVisible();
  await expect(page.getByRole('switch', { name: l.on })).toBeChecked();
  await button(loyaltyWords.pl.cap).click();
  await expect(page.getByLabel(l.cashback, { exact: true })).toHaveValue('5');
  await expect(button(t.products.title)).toHaveCount(0);
  await twice(button(t.offline.retry));
  await expect(button(t.products.title)).toBeVisible();
  expect(reads).toBe(2);
  await button(l.tiers).click();
  const period = page.getByLabel(l.tierPeriod, { exact: true });
  await expect(period).toHaveValue('365');
  await period.fill('150');
  await expect
    .poll(() =>
      page.evaluate(
        (key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.value?.period,
        prefix + '.org.loc',
      ),
    )
    .toBe('150');
});

test('a failed conflict reload blocks stale saves until the program is refreshed', async ({
  page,
}) => {
  await setup(page);
  const t = DICTIONARIES.pl,
    l = t.loyalty;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  let reads = 0;
  const writes: unknown[] = [];
  await page.route(path + 'program', (r) => {
    if (r.request().method() === 'GET')
      return ++reads === 2
        ? r.fulfill(failure)
        : r.fulfill({ json: { ...program, version: reads } });
    const body = r.request().postDataJSON();
    writes.push(body);
    return writes.length === 1
      ? r.fulfill(conflict)
      : r.fulfill({ json: { ...program, ...body, version: 4 } });
  });
  await openAuditSalon(page, preview());
  await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
  await button(l.open).click();
  await button(loyaltyWords.pl.cap).click();
  const rate = page.getByLabel(l.cashback, { exact: true });
  await rate.fill('12');
  const save = button(l.rulesSave);
  await twice(save);
  const refresh = button(t.day.refresh + ' · ' + l.title);
  await expect(refresh).toBeVisible();
  await expect(save).toBeDisabled();
  await expect(rate).toHaveValue('12');
  await twice(refresh);
  await expect(save).toBeEnabled();
  await twice(save);
  await expect(page.getByRole('status')).toHaveText(l.rulesSaved);
  expect(writes).toMatchObject([
    { version: 1, cashbackPercent: 12 },
    { version: 3, cashbackPercent: 12 },
  ]);
});
