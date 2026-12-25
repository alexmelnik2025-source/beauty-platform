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
test('earned and spent points and active bonuses at 320px and 200%', async ({ page }) => {
  const service = 'Regeneracja włosów z modelowaniem';
  const product = 'Odżywka intensywnie regenerująca';
  const reply = (url: string, json: unknown) => page.route(url, (r) => r.fulfill({ json }));
  await reply('**' + auditBase + '/services', [{ id: 's', name: service, active: true }]);
  await reply('**' + auditBase + '/products', { products: [{ id: 'p', name: product }] });
  const program = {
    enabled: true,
    version: 1,
    cashbackPercent: 3,
    earnRules: [{ serviceId: 's', serviceName: service, locationId: 'loc', points: 50 }],
  };
  let saved: unknown;
  await page.route(path + 'program', (r) => {
    if (r.request().method() === 'PUT') saved = r.request().postDataJSON();
    return r.fulfill({ json: program });
  });
  await reply(path + 'transactions?*', []);
  await reply(path + 'bonus-rules', {
    rules: [
      {
        id: 'b',
        name: 'Premia za kolejną wizytę',
        multiplier: 2,
        extraPoints: 100000,
        withinDays: null,
        staff: [],
        weekdays: [2],
      },
    ],
  });
  await open(page, l.open, l.title);
  const click = (name: string) => button(page, name).click();
  const group = page.getByRole('button', { name: /50%$/ });
  await expect(group).toContainText(service);
  await fits(page);
  await group.click();
  const rate = page.getByLabel(w.rate, { exact: true });
  await expect(rate).toHaveValue('50');
  await fits(page);
  await click(l.cancel);
  await click(pl.services.title);
  await page.getByRole('checkbox', { name: service }).click();
  await fits(page);
  await click(pl.products.title + ' · 1');
  await page.getByRole('checkbox', { name: product }).click();
  await fits(page);
  await click(w.save);
  await expect.poll(() => saved).toMatchObject({ spendServiceIds: ['s'], spendProductIds: ['p'] });
  await click(w.promos);
  await expect(page.getByText('Premia za kolejną wizytę')).toBeVisible();
  await fits(page);
  const badge = page.getByText('×2 · +100000', { exact: true });
  await expect
    .poll(() =>
      badge.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const background = el.parentElement!.getBoundingClientRect();
        return box.left >= background.left && box.right <= background.right;
      }),
    )
    .toBe(true);
  await click(l.bonusChange);
  await expect(button(page, l.bonusSave)).toBeVisible();
  await fits(page);
});
