import { expect, test, type Locator, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import type { TiersSave } from '../../mobile-business/src/tiers';
import { loyaltyWords } from '../../mobile-business/src/loyaltyWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
const twice = (button: Locator) =>
  button.evaluate((el: HTMLElement) => {
    el.click();
    el.click();
  });

async function layout(page: Page, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  const clipped = await page
    .locator(':is([role=button],[role=switch],[role=checkbox],input):visible')
    .evaluateAll((nodes) =>
      nodes.flatMap((node) => {
        const rect = node.getBoundingClientRect();
        return rect.left < -0.5 ||
          rect.right > innerWidth + 0.5 ||
          rect.width < 44 ||
          rect.height < 44
          ? [node.getAttribute('aria-label')]
          : [];
      }),
    );
  expect(clipped).toEqual([]);
  for (const label of await page
    .locator(':is([role=heading],[role=alert],[role=checkbox]):visible')
    .all())
    await expectAuditTextFits(label);
}

async function swipeDown(page: Page, title: Locator) {
  const { x, y } = await title.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return { x: box.left + 10, y: box.top + 10 };
  });
  const session = await page.context().newCDPSession(page);
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x, y: y + 86 }],
  });
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await session.detach();
}

for (const width of [320, 390]) {
  test.describe('AN ' + width, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, locale: 'pl-PL' });
    test('loyalty sheets, validation and retry at 130%', async ({ page }) => {
      const t = DICTIONARIES.pl,
        l = t.loyalty,
        w = loyaltyWords.pl;
      const name = 'Strzyżenie z modelowaniem i pielęgnacją włosów';
      const path = '**/v1/organizations/org/loyalty/';
      await installAuditSession(page, 'owner');
      const reply = (url: string, json: unknown) => page.route(url, (r) => r.fulfill({ json }));
      await reply('**' + auditBase + '/services', [{ name, id: 'cut', active: true }]);
      await reply('**' + auditBase + '/products', { products: [] });
      await reply(path + 'transactions?*', []);
      await reply(path + 'bonus-rules', { rules: [] });
      const program = { enabled: true, version: 1, cashbackPercent: 5, earnRules: [] };
      const writes: unknown[] = [];
      await page.route(path + 'program', (route) => {
        const req = route.request();
        if (req.method() === 'GET') return route.fulfill({ json: program });
        writes.push(req.postDataJSON());
        if (writes.length === 1)
          return route.fulfill({ status: 400, json: { code: 'BAD_REQUEST' } });
        return route.fulfill({ json: { ...program, ...req.postDataJSON(), version: 2 } });
      });
      const tiers: TiersSave[] = [];
      await page.route(path + 'tiers', (route) => {
        const req = route.request();
        if (req.method() === 'GET')
          return route.fulfill({ json: { basis: 'visits', periodDays: 365, tiers: [] } });
        const body: TiersSave = req.postDataJSON();
        tiers.push(body);
        if (tiers.length === 1)
          return route.fulfill({ status: 400, json: { code: 'BAD_REQUEST' } });
        return route.fulfill({
          json: {
            ...body,
            tiers: body.tiers.map((tier, i) => ({ ...tier, id: 'tier-' + i })),
          },
        });
      });
      await openAuditSalon(page, preview());
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
      await button(l.open).click();
      const title = page.getByRole('heading', { name: l.title, exact: true });
      const size = () => title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const before = await size();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      expect(await size()).toBeCloseTo(before * 1.3, 1);
      await layout(page, width);
      const open = button(t.services.title);
      const close = button(t.visit.close);
      await open.click();
      await close.click();
      await open.click();
      await close.click({ trial: true });
      await page.mouse.click(10, 10);
      await expect(close).toHaveCount(0);
      await open.click();
      await close.click({ trial: true });
      await swipeDown(page, page.getByRole('heading', { name: w.spend, exact: true }).last());
      await expect(close).toHaveCount(0);
      expect(writes).toHaveLength(0);
      await open.click();
      const service = page.getByRole('checkbox', { name });
      await service.check();
      await twice(button(w.save));
      await expect(page.getByRole('alert')).toHaveText(t.error.generic);
      await expect(service).toBeChecked();
      await layout(page, width);
      expect(writes).toEqual([expect.objectContaining({ spendServiceIds: ['cut'] })]);
      await twice(button(t.retry));
      await expect(page.getByRole('status')).toHaveText(l.rulesSaved);
      expect(writes).toEqual([writes[0], writes[0]]);
      await button(l.tiers).click();
      await button(l.tierAdd).click();
      const save = button(l.tiersSave);
      await save.click();
      const n = { n: '1' };
      const tier = page.getByLabel(fill(l.tierName, n), { exact: true });
      await expect(tier).toHaveAccessibleDescription('! ' + fill(l.tiersProblem.name, n));
      await tier.fill('Stali klienci z długim stażem');
      const threshold = page.getByLabel(fill(l.tierThresholdVisits, n), { exact: true });
      await expect(threshold).toHaveAttribute('aria-invalid', 'true');
      await expect(threshold).toHaveAccessibleDescription('! ' + fill(l.tiersProblem.threshold, n));
      await layout(page, width);
      expect(tiers).toHaveLength(0);
      await threshold.fill('12');
      await twice(save);
      await expect(page.getByRole('alert')).toHaveText(t.error.generic);
      await expect(threshold).toHaveValue('12');
      expect(tiers).toHaveLength(1);
      expect(tiers[0]?.tiers).toEqual([
        { name: 'Stali klienci z długim stażem', threshold: 12, discountPercent: 0 },
      ]);
      await twice(save);
      await expect(page.getByRole('status')).toHaveText(l.tiersSaved);
      expect(tiers).toEqual([tiers[0], tiers[0]]);
      await layout(page, width);
    });
  });
}
