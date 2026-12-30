import { expect, test, type Page } from '@playwright/test';
import { auditBase, installAuditSession, openAuditSalon, useAuditPreview } from './audit-business';
import { pl } from '../../mobile-business/src/locales/pl';

const preview = useAuditPreview();
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  for (const [path, json] of Object.entries({
    'service-categories': [],
    'staff-prices': { prices: [], durations: [] },
    'happy-hours': { rules: [] },
    'gift-vouchers': {
      vouchers: [
        {
          id: 'one',
          code: 'WWWWWWWWWWWWWWWWWWWW',
          status: 'active',
          amountGrosze: 5000,
          balanceGrosze: 5000,
          validUntil: null,
          soldDate: '2026-12-15',
          recipient: 'Aleksandra Kowalska-Nowak',
        },
      ],
      activeBalanceGrosze: 5000,
      expiringSoon: { until: '2027-01-20', count: 0, balanceGrosze: 0 },
    },
  }))
    await page.route('**' + auditBase + '/' + path, (r) => r.fulfill({ json }));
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
      '[role="button"],[role="switch"],[role="checkbox"],input,textarea',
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

      const box = el.getBoundingClientRect();
      for (const word of node.textContent.matchAll(/\S+/g)) {
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        for (const line of range.getClientRects()) {
          if (
            line.left < Math.max(0, box.left) - 1 ||
            line.right > Math.min(innerWidth, box.right) + 1 ||
            line.top < box.top - 1 ||
            line.bottom > box.bottom + 1
          ) {
            errors.push(word[0]);
            break;
          }
        }
      }
    }
    return errors;
  });
  expect.soft(issues).toEqual([]);
}
test('service options at 200%', async ({ page }) => {
  const u = pl.services;
  await open(page, u.open, u.title);
  await button(page, u.addService).click();
  await button(page, pl.navigation.more + ' ▸').click();
  await fits(page);
  await page.getByRole('checkbox', { name: u.active }).click();
});
test('scheduled discount at 200%', async ({ page }) => {
  const h = pl.happyHours;
  await open(page, h.open, h.title);
  await button(page, h.add).click();
  await button(page, h.scheduled).click();
  await expect(page.getByText(h.start, { exact: true })).toBeVisible();
  await fits(page);
  await button(page, h.cancel).click();
});
test('last minute discount at 200%', async ({ page }) => {
  const h = pl.happyHours;
  await open(page, h.open, h.title);
  await button(page, h.add).click();
  await button(page, h.lastMinute).click();
  await expect(page.getByText(h.lastMinuteHours, { exact: true })).toBeVisible();
  await fits(page);
  await button(page, h.cancel).click();
});
test('voucher sale at 200%', async ({ page }) => {
  const v = pl.vouchers;
  await open(page, v.open, v.title);
  await expect(page.getByText(/WWWWWWWWWWWWWWWWWWWW/).first()).toBeVisible();
  const code = page.getByRole('textbox', { name: v.code, exact: true });
  await code.fill('WWWWWWWWWWWWWWWWWWWW');
  await expect
    .poll(() =>
      code.evaluate(
        (el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1,
      ),
    )
    .toBe(true);
  await button(page, v.newTitle).click();
  await fits(page);
  await button(page, v.newTitle).click();
});
