import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-business/src/i18n';
import { loyaltyWords, loyaltyCount } from '../../mobile-business/src/loyaltyWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();

async function checkLayout(page: Page, width: number) {
  // During the modal's slide, fractional translations can turn 44px into
  // 43.99994px in a DOMRect. Measure the settled controls at the full threshold.
  await page.evaluate(async () => {
    const slides = document
      .getAnimations()
      .filter(
        (animation) =>
          animation instanceof CSSAnimation &&
          animation.effect?.getComputedTiming().endTime !== Infinity,
      );
    await Promise.all(slides.map((animation) => animation.finished));
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  const controls = page.locator(':is([role=button],[role=switch],[role=checkbox],input):visible');
  const issues = await controls.evaluateAll((nodes) =>
    nodes.flatMap((node) => {
      const { left, right, width, height } = node.getBoundingClientRect();
      return left < -0.5 || right > innerWidth + 0.5 || width < 44 || height < 44
        ? [{ name: node.getAttribute('aria-label'), left, right, width, height }]
        : [];
    }),
  );
  expect(issues).toEqual([]);
  for (const label of await page.getByRole('heading').all()) await expectAuditTextFits(label);
}

for (const locale of ['pl', 'ru'] as const) {
  const t = DICTIONARIES[locale];
  const l = t.loyalty;
  const w = loyaltyWords[locale];
  const name =
    locale === 'pl' ? 'Strzyżenie i modelowanie długich włosów' : 'Стрижка и укладка длинных волос';
  for (const width of [320, 390]) {
    test.describe('SZ ' + locale + ' ' + width, () => {
      test.use({
        isMobile: true,
        locale: locale === 'pl' ? 'pl-PL' : 'ru-RU',
        viewport: { width, height: 844 },
      });
      test('loyalty controls and field errors at 130%', async ({ page }) => {
        await installAuditSession(page, 'owner');
        const reply = (path: string, json: unknown) =>
          page.route(path, (route) => route.fulfill({ json }));
        const path = '**/v1/organizations/org/loyalty/';
        await reply('**' + auditBase + '/services', [{ id: 'cut', name, active: true }]);
        await reply('**' + auditBase + '/products', { products: [] });
        await reply(path + 'program', {
          enabled: true,
          version: 1,
          cashbackPercent: 5,
          earnRules: [],
        });
        await reply(path + 'transactions?*', []);
        await reply(path + 'tiers', { basis: 'visits', periodDays: 365, tiers: [] });
        await reply(path + 'bonus-rules', { rules: [] });
        await openAuditSalon(page, preview());
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
        await button(l.open).click();
        const title = page.getByRole('heading', { name: l.title, exact: true });
        const size = () => title.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        const before = await size();
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
        expect(await size()).toBeCloseTo(before * 1.3, 1);
        const program = page.getByRole('switch', { name: l.on });
        await expect(program).toBeChecked();
        await program.click();
        await expect(page.getByRole('switch', { name: l.off })).not.toBeChecked();
        await page.getByRole('switch', { name: l.off }).click();
        const group = button(w.change + ' · ' + w.general + ' · 5%');
        await expectAuditTextFits(group.getByText(name));
        await expectAuditTextFits(group);
        await checkLayout(page, width);
        await group.click();
        const rate = page.getByLabel(w.rate, { exact: true });
        await rate.fill('51');
        await button(w.save + ' · ' + loyaltyCount(locale, 'services', 1)).click();
        await expect(rate).toHaveAttribute('aria-invalid', 'true');
        await expect(rate).toHaveAccessibleDescription(
          '! ' + fill(l.numberRange, { min: '0', max: '50' }),
        );
        await expectAuditTextFits(page.getByRole('alert'));
        await checkLayout(page, width);
        await rate.fill('5');
        await expect(page.getByRole('alert')).toHaveCount(0);
        await button(l.cancel).click();
        await button(t.services.title).click();
        const allow = page.getByRole('switch', { name: w.allow });
        await expect(allow).toBeChecked();
        await expectAuditTextFits(allow);
        await checkLayout(page, width);
        await allow.click();
        await expect(allow).not.toBeChecked();
        await expect(page.getByRole('checkbox', { name })).toHaveCount(0);
        await button(t.products.title + ' · 0').click();
        await expect(allow).toBeChecked();
        await button(l.cancel).click();
        await button(w.promos).click();
        await expectAuditTextFits(button(w.add + ' · ' + w.quiet));
        await checkLayout(page, width);
        await button(w.custom).click();
        await button(l.bonusSave).click();
        const rule = page.getByLabel(fill(l.bonusName, { n: '1' }));
        await expect(rule).toHaveAttribute('aria-invalid', 'true');
        await expect(rule).toHaveAccessibleDescription(
          '! ' + fill(l.bonusProblem.name, { n: '1' }),
        );
        await expectAuditTextFits(page.getByRole('alert'));
        await checkLayout(page, width);
      });
    });
  }
}
