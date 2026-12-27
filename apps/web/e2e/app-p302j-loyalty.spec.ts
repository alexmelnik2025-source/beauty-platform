import { expect, test, type Page } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';
import { pl } from '../../mobile-business/src/locales/pl';
import { loyaltyWords } from '../../mobile-business/src/loyaltyWords';

const preview = useAuditPreview();
const l = pl.loyalty;
const w = loyaltyWords.pl;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await openAuditSalon(page, preview());
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
});

test('a partially missing staff list keeps the known name and marks the missing specialist', async ({
  page,
}) => {
  const h = pl.happyHours;
  await page.route('**' + auditBase + '/happy-hours', (r) =>
    r.fulfill({
      json: {
        rules: [
          {
            id: 'one',
            kind: 'hours',
            weekdays: [1],
            start: '10:00',
            end: '11:00',
            discountPercent: 10,
            lastMinuteHours: null,
            staffIds: ['staff', 'gone'],
            serviceIds: [],
          },
        ],
      },
    }),
  );
  await button(page, h.open).click();
  const staff = page.getByText(h.staff + ': Anna');
  await expect(staff).toHaveText(h.staff + ': Anna, Brak osoby na liście zespołu');
});

async function loyalty(page: Page) {
  const path = '**/v1/organizations/org/loyalty/';
  const reply = (url: string, json: unknown) => page.route(path + url, (r) => r.fulfill({ json }));
  await reply('program', { enabled: true, version: 1, cashbackPercent: 3, earnRules: [] });
  await reply('transactions?*', []);
  await reply('tiers', {
    basis: 'visits',
    periodDays: 365,
    tiers: [{ name: 'WWW Premium', threshold: 10, discountPercent: 100, id: 'gold' }],
  });
  await reply('bonus-rules', { rules: [] });
  await button(page, l.open).click();
}
test('staff and weekdays in two bonus rules can be distinguished by accessible name', async ({
  page,
}) => {
  await loyalty(page);
  await button(page, w.promos).click();
  await button(page, w.custom).click();
  await button(page, l.bonusAdd).click();
  const people = page.getByRole('checkbox', { name: /Anna/ });
  await expect(people.first()).toHaveAccessibleName('Anna · zasada 1');
  await expect(people.last()).toHaveAccessibleName('Anna · zasada 2');
  const mondays = page.getByRole('button', { name: /pon\./ });
  await expect(mondays.first()).toHaveAccessibleName('pon. · zasada 1');
  await expect(mondays.last()).toHaveAccessibleName('pon. · zasada 2');
  await mondays.last().click();
  await expect(mondays.first()).toHaveAttribute('aria-pressed', 'false');
  await expect(mondays.last()).toHaveAttribute('aria-pressed', 'true');
});
test('a tier with the maximum discount fits at 200%', async ({ page }) => {
  await loyalty(page);
  await button(page, l.tiers).click();
  const tier = page.getByRole('button', { name: /^WWW Premium ·/ });
  await expect(tier).toBeVisible();
  const discount = tier.getByText('−100%', { exact: true });
  const size = () => discount.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  await expectAuditTextFits(tier);
});
