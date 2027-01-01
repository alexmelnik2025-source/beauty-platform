import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { expect, test, type Page } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';
import { pl } from '../../mobile-business/src/locales/pl';
import { promoWords } from '../../mobile-business/src/promoWords';
import { settleName } from './visit-checkout';

const url = useAuditPreview();
const w = promoWords.pl;
const base = '**' + auditBase;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00Z'));
});
test('service promo codes at 200%: create, select a service, edit and stop', async ({ page }) => {
  await page.route(base + '/happy-hours', (r) => r.fulfill({ json: { rules: [] } }));
  await page.route(base + '/services', (r) =>
    r.fulfill({ json: [{ id: 'cut', name: 'Combo', active: true }] }),
  );
  const path = base + '/promo-codes';
  const code = {
    id: 'one',
    code: 'ZIMA20',
    percent: 20,
    amountGrosze: null,
    serviceIds: ['cut'],
    validUntil: null,
    version: 1,
    uses: 0,
    status: 'active',
    firstVisitOnly: false,
    oncePerClient: true,
    maxUses: null,
  };
  const ended = {
    ...code,
    id: 'two',
    code: 'LATO10',
    validUntil: '2026-08-31',
    uses: 41,
    maxUses: 50,
    status: 'expired',
  };
  const edited = {
    ...code,
    percent: null,
    amountGrosze: 3000,
    version: 2,
    firstVisitOnly: true,
    oncePerClient: false,
    maxUses: 50,
    uses: 12,
  };
  await page.route(path, (r) =>
    r.fulfill({ json: r.request().method() === 'POST' ? [code, ended] : [ended] }),
  );
  await page.route(path + '/one', (r) => r.fulfill({ json: [edited, ended] }));
  await page.route(path + '/one/stop', (r) =>
    r.fulfill({ json: [{ ...edited, status: 'stopped' }, ended] }),
  );
  await openAuditSalon(page, url());
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  await button(page, pl.happyHours.open).click();
  const heading = page.getByRole('heading', { name: pl.happyHours.title, exact: true });
  const size = () => heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
  await button(page, w.title).click();
  await expectAuditTextFits(page.getByRole('button', { name: /LATO10/ }));
  await expect(page.getByRole('button', { name: /LATO10/ })).toContainText(w.uses + ': 41 z 50');
  await button(page, '+ ' + w.add).click();
  const save = button(page, pl.happyHours.save);
  await save.click();
  await expect(page.getByText(w.invalid, { exact: false })).toBeVisible();
  await page.getByRole('textbox', { name: w.code, exact: true }).fill(' zima 20 ');
  await page.getByRole('textbox', { name: w.discount, exact: true }).fill('20');
  await button(page, w.all).click();
  await page.getByRole('checkbox', { name: 'Combo' }).click();
  await expectAuditTextFits(save);
  const post = page.waitForRequest(path);
  await save.click();
  expect((await post).postDataJSON()).toEqual({
    code: 'ZIMA20',
    serviceIds: ['cut'],
    percent: 20,
    amountGrosze: null,
    validUntil: null,
    firstVisitOnly: false,
    oncePerClient: true,
    maxUses: null,
  });
  const row = page.getByRole('button', { name: /ZIMA20/ });
  await expectAuditTextFits(row);
  await row.click();
  await button(page, 'zł').click();
  await page.getByRole('textbox', { name: w.discount, exact: true }).fill('30');
  // The new settings: two switches and the total limit, with its error at the field.
  const first = page.getByRole('switch', { name: w.firstVisitOnly, exact: true });
  const once = page.getByRole('switch', { name: w.oncePerClient, exact: true });
  const limit = page.getByRole('textbox', { name: w.maxUses, exact: true });
  await expect(first).toHaveAttribute('aria-checked', 'false');
  await expect(once).toHaveAttribute('aria-checked', 'true');
  await expect(limit).toHaveValue('');
  for (const control of [first, once, limit]) await expectAuditTextFits(control);
  await first.click();
  await once.click();
  await expect(first).toHaveAttribute('aria-checked', 'true');
  await expect(once).toHaveAttribute('aria-checked', 'false');
  await limit.fill('0');
  await save.click();
  await expect(page.getByText(w.badLimit, { exact: false })).toBeVisible();
  await limit.fill('50');
  await expect(page.getByText(w.badLimit, { exact: false })).toHaveCount(0);
  const update = page.waitForRequest(path + '/one');
  await save.click();
  expect((await update).postDataJSON()).toMatchObject({
    amountGrosze: 3000,
    percent: null,
    version: 1,
    firstVisitOnly: true,
    oncePerClient: false,
    maxUses: 50,
  });
  await expect(row).toContainText('−30 zł');
  await expect(row).toContainText(w.uses + ': 12 z 50');
  await row.click();
  await button(page, w.stop).click();
  await expect(page.getByText(w.confirm)).toBeVisible();
  await button(page, w.stop).click();
  await expect(row).toBeDisabled();
  await expect(row).toContainText(w.stopped);
});

test('the visit and checkout show the saved promo amount even when a bonus is paid', async ({
  page,
}) => {
  const date = '2026-12-15';
  const visit = {
    id: 'visit',
    version: 2,
    date,
    time: '11:00',
    start: date + 'T10:00:00Z',
    end: date + 'T10:30:00Z',
    durationMinutes: 30,
    service: { id: 'cut', name: 'Combo' },
    priceGrosze: 15000,
    discountGrosze: 3000,
    promoCode: { code: 'ZIMA20', currency: 'PLN', discountGrosze: 3000 },
    staff: { id: 'staff', displayName: 'Anna' },
    customer: { id: 'ewa', name: 'Ewa' },
    status: 'completed',
    paidAt: null,
    tipGrosze: 0,
    paidBonusGrosze: 2000,
  };
  await page.route(base + '/calendar?*', (r) =>
    r.fulfill({
      json: {
        from: date,
        location: { timezone: 'Europe/Warsaw', currency: 'PLN' },
        staff: [],
        appointments: [visit],
      },
    }),
  );
  const path = base + '/appointments/visit';
  await page.route(path, (r) => r.fulfill({ json: visit }));
  await page.route(path + '/photos', (r) => r.fulfill({ json: { items: [] } }));
  await page.route(path + '/products', (r) => r.fulfill({ json: { sales: [], totalGrosze: 0 } }));
  await page.route(base + '/products', (r) => r.fulfill({ json: { products: [] } }));
  await page.route(path + '/reservations', (r) =>
    r.fulfill({ json: { reservations: [], toHandGrosze: 0 } }),
  );
  await openAuditSalon(page, url());
  await page.getByRole('button', { name: /Ewa · Combo/ }).click();
  const line = page.getByText('Kod ZIMA20: −30 zł', { exact: true });
  await expect(line).toBeVisible();
  await page.getByRole('button', { name: settleName() }).click();
  await expect(page.getByRole('heading', { name: pl.checkout.settle })).toBeVisible();
  await expect(page.getByText(/^Cena 150\s*zł · kod ZIMA20: −30 zł$/)).toBeVisible();
  await expect(page.getByRole('button', { name: /100,00.*zł/ })).toBeVisible();
});

for (const locale of ['en', 'ru', 'uk'] as const) {
  test('promo list and editor at 200% in ' + locale, async ({ page }) => {
    const t = DICTIONARIES[locale];
    const words = promoWords[locale];
    await page.addInitScript(
      (lang) => localStorage.setItem('beauty.business.locale', lang),
      locale,
    );
    await page.route(base + '/happy-hours', (r) => r.fulfill({ json: { rules: [] } }));
    await page.route(base + '/promo-codes', (r) =>
      r.fulfill({
        json: [
          {
            id: 'one',
            code: 'WWWWWWWWWWWWWWWWWWWW',
            percent: 100,
            amountGrosze: null,
            serviceIds: [],
            validUntil: '2027-01-31',
            version: 1,
            uses: 14,
            status: 'active',
            firstVisitOnly: true,
            oncePerClient: true,
            maxUses: 50,
          },
        ],
      }),
    );
    await openAuditSalon(page, url());
    await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
    await button(page, t.happyHours.open).click();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    await button(page, words.title).click();
    const row = page.getByRole('button', { name: /WWWW/ });
    await expectAuditTextFits(row);
    await expect(row).toContainText(`${words.uses}: 14 ${words.of} 50`);
    await expectAuditTextFits(button(page, '+ ' + words.add));
    await button(page, '+ ' + words.add).click();
    await expectAuditTextFits(page.getByRole('heading', { name: words.add }));
    await expectAuditTextFits(button(page, words.forever));
    await button(page, words.forever).click();
    await page.getByRole('textbox', { name: words.until, exact: true }).fill('2027-01-31');
    for (const name of [words.firstVisitOnly, words.oncePerClient])
      await expectAuditTextFits(page.getByRole('switch', { name, exact: true }));
    await expectAuditTextFits(page.getByText(words.maxUses, { exact: true }));
    // Only the limit is wrong, so its error is the one shown.
    await page.getByRole('textbox', { name: words.code, exact: true }).fill('START');
    await page.getByRole('textbox', { name: words.discount, exact: true }).fill('10');
    await page.getByRole('textbox', { name: words.maxUses, exact: true }).fill('0');
    await button(page, t.happyHours.save).click();
    await expectAuditTextFits(page.getByText(words.badLimit, { exact: false }));
    await expectAuditTextFits(button(page, t.happyHours.save));
  });
}

test('shows unavailable services on the last day of a promotion at 200%', async ({ page }) => {
  await page.route(base + '/happy-hours', (r) =>
    r.fulfill({
      json: {
        rules: [
          {
            id: 'rule',
            kind: 'hours',
            weekdays: [2],
            start: '10:00',
            end: '12:00',
            discountPercent: 20,
            staffIds: [],
            serviceIds: ['old', 'gone'],
            lastMinuteHours: null,
          },
        ],
      },
    }),
  );
  await page.route(base + '/services', (r) =>
    r.fulfill({ json: [{ id: 'old', name: 'Combo', active: false }] }),
  );
  await page.route(base + '/promo-codes', (r) =>
    r.fulfill({
      json: [
        {
          id: 'one',
          code: 'ZIMA',
          percent: 100,
          amountGrosze: null,
          serviceIds: ['old', 'gone'],
          validUntil: '2026-12-15',
          version: 1,
          uses: 3,
          status: 'active',
        },
      ],
    }),
  );
  await openAuditSalon(page, url());
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  await button(page, pl.happyHours.open).click();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  const label = 'Combo · ' + pl.services.hidden;
  const scope = label + ', Brak usługi w katalogu';
  await expectAuditTextFits(page.getByText(pl.happyHours.services + ': ' + scope, { exact: true }));
  await button(page, w.title).click();
  const row = page.getByRole('button', { name: /ZIMA/ });
  await expect(row).toContainText('15 grudnia 2026');
  await expect(row).toContainText(scope);
  await expectAuditTextFits(row);
  await row.click();
  await button(page, scope).click();
  await expectAuditTextFits(page.getByRole('checkbox', { name: label }));
});
