import { expect, test, type Page } from '@playwright/test';
import { auditBase, installAuditSession, openAuditSalon, useAuditPreview } from './audit-business';
import { pl } from '../../mobile-business/src/locales/pl';
import { loyaltyWords } from '../../mobile-business/src/loyaltyWords';

const preview = useAuditPreview();
const w = loyaltyWords.pl;
const l = pl.loyalty;
const path = '**/v1/organizations/org/loyalty/';
const items = [
  'Strzyżenie krótkie',
  'Broda',
  'Koloryzacja blond',
  'Tonowanie włosów',
  'Konsultacja',
].map((name, i) => ({ name, id: String(i), active: true }));
const earnRules = (rows: { serviceId: string; points: number }[]) =>
  rows.map((r) => ({ ...r, serviceName: items[Number(r.serviceId)]!.name, locationId: 'loc' }));

async function setup(page: Page) {
  await installAuditSession(page, 'owner');
  const reply = (url: string, json: unknown) => page.route(url, (r) => r.fulfill({ json }));
  const program = {
    enabled: true,
    version: 1,
    cashbackPercent: 3,
    earnRules: earnRules([
      { serviceId: '2', points: 5 },
      { serviceId: '3', points: 5 },
      { serviceId: '4', points: 0 },
    ]),
  };
  await reply('**' + auditBase + '/services', items);
  await reply('**' + auditBase + '/products', {
    products: [
      { id: 'p', name: 'Szampon' },
      { id: 'q', name: 'Pasta' },
    ],
  });
  await reply(path + 'transactions?*', []);
  const writes: Record<string, unknown[]> = {};
  for (const [resource, initial] of Object.entries({
    program,
    'earn-rules': program,
    tiers: {
      basis: 'visits',
      periodDays: 365,
      tiers: [{ name: 'Złoto', threshold: 10, discountPercent: 5, id: 'gold' }],
    },
    'bonus-rules': { rules: [] },
  })) {
    const calls: unknown[] = [];
    writes[resource] = calls;
    await page.route(
      resource === 'earn-rules' ? '**' + auditBase + '/loyalty/earn-rules' : path + resource,
      (route) => {
        if (route.request().method() === 'GET') return route.fulfill({ json: initial });
        expect(route.request().method()).toBe('PUT');
        const body = route.request().postDataJSON();
        calls.push(body);
        if (resource === 'earn-rules') program.earnRules = earnRules(body.rules);
        if (resource === 'bonus-rules')
          return route.fulfill({
            json: {
              rules: body.rules.map((r: { staffIds: string[] }, id: number) => ({
                ...r,
                id: String(id),
                staff: r.staffIds.map((id) => ({ id, displayName: 'Anna' })),
              })),
            },
          });
        if (resource === 'tiers')
          return route.fulfill({ json: { ...body, tiers: [{ ...body.tiers[0], id: 'gold' }] } });
        return route.fulfill({ json: { ...program, ...body, version: ++program.version } });
      },
    );
  }
  await openAuditSalon(page, preview());
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  await page.getByRole('button', { name: l.open, exact: true }).click();
  const heading = page.getByRole('heading', { name: l.title, exact: true });
  const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
  expect(await size()).toBeCloseTo(before * 1.3, 1);
  return writes;
}

for (const width of [320, 390]) {
  test.describe('LY1 ' + width, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    test('groups, spending, tiers and promotions at 130%', async ({ page }) => {
      const writes = await setup(page);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const choice = (name: string) => page.getByRole('checkbox', { name, exact: true });
      const shot = (name: string) =>
        page.screenshot({
          path: `e2e/screenshots/ly1-${width}-${name}.png`,
          animations: 'disabled',
        });
      const fits = async () => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        for (const heading of await page.getByRole('heading').all()) {
          const overflow = await heading.evaluate((el) => {
            const box = el.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(el);
            return Array.from(range.getClientRects())
              .filter(
                (line) =>
                  line.width &&
                  (line.left < box.left - 1 ||
                    line.right > box.right + 1 ||
                    line.top < box.top - 2 ||
                    line.bottom > box.bottom + 2),
              )
              .map((line) => line.toJSON());
          });
          expect(overflow, await heading.innerText()).toEqual([]);
        }
        for (const box of await page
          .locator('[role="button"]:visible,[role="checkbox"]:visible,[role="switch"]:visible')
          .evaluateAll((nodes) => nodes.map((el) => el.getBoundingClientRect().toJSON()))) {
          expect(box.left).toBeGreaterThanOrEqual(0);
          expect(box.right).toBeLessThanOrEqual(width + 0.5);
          expect(box.height).toBeGreaterThanOrEqual(44);
        }
      };
      await expect(page.getByText(/Wizyta za 100\s*zł → klient dostaje 3\s*zł/)).toBeVisible();
      await expect(button('Zmień · Bez bonusów · 0%')).toContainText('Konsultacja');
      await fits();
      await shot('main');
      await button('Zmień · 2 usługi · 5%').click();
      await expect(choice('Broda')).toContainText('3%');
      await expect(choice('Konsultacja')).toContainText('0%');
      await shot('group');
      await choice('Tonowanie włosów').uncheck();
      await page.getByLabel(w.search).fill('bro');
      await expect(choice('Koloryzacja blond')).toHaveCount(0);
      await choice('Broda').check();
      await page.getByLabel(w.rate, { exact: true }).fill('6');
      await fits();
      await button('Zapisz · 2 usługi').click();
      await expect(button('Zmień · 2 usługi · 6%')).toContainText('Broda');
      expect(writes['earn-rules']).toEqual([
        {
          rules: [
            { serviceId: '1', points: 6 },
            { serviceId: '2', points: 6 },
            { serviceId: '4', points: 0 },
          ],
        },
      ]);
      await button(pl.services.title).click();
      await choice('Broda').check();
      await shot('spend');
      await button('Produkty · 2').click();
      await choice('Szampon').check();
      await fits();
      await button(w.save).click();
      await expect(button(pl.products.title)).toContainText('1 wybrany');
      expect(writes.program).toMatchObject([{ spendProductIds: ['p'], spendServiceIds: ['1'] }]);
      await button(pl.products.title).click();
      await choice(w.allProducts).check();
      await button(w.save).click();
      await expect(button(pl.products.title)).toContainText(w.all);
      expect(writes.program?.[1]).toMatchObject({ spendProductIds: [], spendServiceIds: ['1'] });
      await button(l.tiers).click();
      await expect(page.getByText(/Złoto .*95\s*zł/)).toBeVisible();
      await fits();
      await shot('tiers');
      await button(w.amount).click();
      await page.getByRole('button', { name: /^Złoto ·/ }).click();
      await page.getByLabel('Od kwoty w PLN (poziom 1)').fill('250,50');
      await button(l.tiersSave).click();
      await expect(page.getByText(l.tiersSaved)).toBeVisible();
      expect(writes.tiers).toMatchObject([
        { basis: 'spend', periodDays: 365, tiers: [{ threshold: 25050, discountPercent: 5 }] },
      ]);
      await button('‹ ' + l.title).click();
      await button(w.promos).click();
      await fits();
      await shot('promotions');
      for (const [index, name] of [w.quiet, w.saturday, w.returnVisit, w.specialist].entries()) {
        await button(w.add + ' · ' + name).click();
        if (name === w.specialist) await button('Anna').click();
        await expect.poll(() => writes['bonus-rules']?.length).toBe(index + 1);
      }
      await expect(page.getByText(/6\s*zł zamiast 3\s*zł/)).toHaveCount(2);
      expect(writes['bonus-rules']?.[3]).toMatchObject({
        rules: [
          { weekdays: [1, 2, 3], multiplier: 2 },
          { weekdays: [6], multiplier: 3 },
          { withinDays: 21, extraPoints: 10, multiplier: 1 },
          { staffIds: ['staff'], multiplier: 2 },
        ],
      });
      await fits();
      await button('‹ ' + l.title).click();
      await button('Zmień · Wszystkie pozostałe usługi · 3%').click();
      await expect(choice('Tonowanie włosów')).toBeChecked();
      await expect(choice('Broda')).not.toBeChecked();
      await page.getByLabel(w.rate, { exact: true }).fill('4');
      await button('Zapisz · 2 usługi').click();
      await expect(button('Zmień · Wszystkie pozostałe usługi · 4%')).toBeVisible();
      expect(writes.program?.[2]).toMatchObject({ cashbackPercent: 4, spendServiceIds: ['1'] });
    });
  });
}
