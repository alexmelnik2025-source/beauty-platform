import { expect, test, type Page } from '@playwright/test';
import { auditBase, installAuditSession, openAuditSalon, useAuditPreview } from './audit-business';
import { pl } from '../../mobile-business/src/locales/pl';
import { loyaltyWords } from '../../mobile-business/src/loyaltyWords';

const preview = useAuditPreview();
const w = loyaltyWords.pl;
const l = pl.loyalty;
const path = '**/v1/organizations/org/loyalty/';
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await openAuditSalon(page, preview());
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
});
async function open(page: Page, name: string, title: string) {
  await button(page, name).click();
  await scaleText(page, title);
}
async function scaleText(page: Page, title: string) {
  const heading = page.getByRole('heading', { name: title, exact: true });
  const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
}
async function fits(page: Page) {
  const issues = await page.evaluate(() => {
    const errors: string[] = [];
    const root = document.querySelector('[aria-modal="true"]') ?? document.body;
    for (const el of root.querySelectorAll(
      '[role="button"],[role="switch"],[role="checkbox"],input',
    )) {
      const box = el.getBoundingClientRect();
      if (box.width && (box.left < -1 || box.right > innerWidth + 1 || box.height < 44))
        errors.push(el.getAttribute('aria-label') ?? el.textContent ?? 'control');
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement!;
      if (!el.offsetHeight || !node.textContent?.trim()) continue;
      range.selectNodeContents(node);
      const box = el.getBoundingClientRect();
      for (const line of range.getClientRects()) {
        if (
          line.left < Math.max(0, box.left) - 1 ||
          line.right > Math.min(innerWidth, box.right) + 1 ||
          line.top < box.top - 1 ||
          line.bottom > box.bottom + 1
        ) {
          errors.push(node.textContent);
          break;
        }
      }
    }
    return errors;
  });
  expect.soft(issues).toEqual([]);
}
test('loyalty settings and sheets at 200%', async ({ page }) => {
  const reply = (url: string, json: unknown) => page.route(url, (r) => r.fulfill({ json }));
  await reply('**' + auditBase + '/services', [{ id: 's', name: 'Broda', active: true }]);
  await reply('**' + auditBase + '/products', { products: [{ id: 'p', name: 'Szampon' }] });
  await reply(path + 'program', { enabled: true, version: 1, cashbackPercent: 3, earnRules: [] });
  await reply(path + 'transactions?*', []);
  await reply(path + 'tiers', {
    basis: 'visits',
    periodDays: 365,
    tiers: [{ name: 'Złoto', threshold: 10, discountPercent: 5, id: 'gold' }],
  });
  await reply(path + 'bonus-rules', { rules: [] });
  await open(page, l.open, l.title);
  const click = (name: string) => button(page, name).click();
  await expect(button(page, l.tiers)).toBeVisible();
  await fits(page);
  await click('Zmień · Wszystkie pozostałe usługi · 3%');
  await page.getByLabel(w.rate, { exact: true }).fill('100');
  await fits(page);
  await click(l.cancel);
  await click(pl.services.title);
  await page.getByRole('checkbox', { name: 'Broda' }).check();
  await click('Produkty · 1');
  await page.getByRole('checkbox', { name: 'Szampon' }).check();
  await fits(page);
  await click(l.cancel);
  await click(l.tiers);
  await expect(page.getByRole('button', { name: /^Złoto ·/ })).toBeVisible();
  await fits(page);
  await click(w.amount);
  await page.getByRole('button', { name: /^Złoto ·/ }).click();
  await fits(page);
  await click('‹ ' + l.title);
  await click(w.promos);
  await expect(button(page, w.add + ' · ' + w.quiet)).toBeVisible();
  await fits(page);
  await click(w.custom);
  await expect(button(page, l.bonusSave)).toBeVisible();
  await fits(page);
});
test('voucher sale at 200%', async ({ page }) => {
  const v = pl.vouchers;
  await page.route('**' + auditBase + '/gift-vouchers', (r) =>
    r.fulfill({
      json: {
        vouchers: [],
        activeBalanceGrosze: 0,
        expiringSoon: { until: '2027-01-20', count: 0, balanceGrosze: 0 },
      },
    }),
  );
  await open(page, v.open, v.title);
  await button(page, v.newTitle).click();
  await page.getByRole('textbox', { name: v.amount, exact: true }).fill('75');
  await fits(page);
});
test('scheduled discount at 200%', async ({ page }) => {
  const h = pl.happyHours;
  await page.route('**' + auditBase + '/happy-hours', (r) => r.fulfill({ json: { rules: [] } }));
  await button(page, h.open).click();
  await button(page, h.add).click();
  await button(page, h.scheduled).click();
  const days = page.getByRole('group', { name: h.days }).getByRole('button');
  await expect(days).toHaveCount(7);
  const rows = () =>
    days.evaluateAll((nodes) => new Set(nodes.map((el) => el.getBoundingClientRect().top)).size);
  expect(await rows()).toBe(1);
  await scaleText(page, h.title);
  await expect.poll(rows).toBeGreaterThan(1);
  await days.last().click();
  await fits(page);
  await button(page, h.cancel).click();
});
