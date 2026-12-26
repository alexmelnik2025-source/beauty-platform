import { expect, test, type Page } from '@playwright/test';
import type { ReferralSettings } from '../../mobile-business/src/api';
import { pl } from '../../mobile-business/src/locales/pl';
import { referralWords } from '../../mobile-business/src/referralWords';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  openAuditSalon,
  useAuditPreview,
} from './audit-business';

/** "Akcje → Poleć znajomego" in the salon app (owner 26.12.2026): the switch and two numbers. */
const url = useAuditPreview();
const w = referralWords.pl;
const base = '**' + auditBase;
const referral = '**/v1/organizations/org/loyalty/referral';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const radio = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });

const saved: ReferralSettings = {
  version: 3,
  enabled: true,
  friendPercent: 15,
  rewardGrosze: 2000,
  loyaltyEnabled: true,
  currency: 'PLN',
  friendsCame: 7,
  bonusesGivenGrosze: 14000,
};

async function open(page: Page, settings: ReferralSettings) {
  const server = { settings, puts: [] as unknown[] };
  await installAuditSession(page, 'owner');
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00Z'));
  await page.route(base + '/happy-hours', (r) => r.fulfill({ json: { rules: [] } }));
  await page.route(base + '/services', (r) => r.fulfill({ json: [] }));
  await page.route(referral, (r) => {
    if (r.request().method() === 'PUT') {
      const body = r.request().postDataJSON() as ReferralSettings;
      server.puts.push(body);
      server.settings = { ...server.settings, ...body, version: body.version + 1 };
    }
    return r.fulfill({ json: server.settings });
  });
  await openAuditSalon(page, url());
  await page.getByRole('tab', { name: pl.navigation.more, exact: true }).click();
  await button(page, pl.happyHours.open).click();
  await expect(page.getByRole('heading', { name: pl.happyHours.title, exact: true })).toBeVisible();
  // Mobile text enlargement, as on a phone with larger text.
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
  // Next to promo codes.
  await expect(button(page, w.title)).toBeVisible();
  await button(page, w.title).click();
  await expect(page.getByRole('heading', { name: w.title, exact: true })).toBeVisible();
  return server;
}

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
}

for (const width of [320, 390]) {
  test.describe(`${width}px at 130%`, () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });

    test('shows what is saved and saves the switch and the two numbers', async ({ page }) => {
      const server = await open(page, saved);
      const toggle = page.getByRole('switch', { name: w.toggle, exact: true });
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
      await expect(toggle).toContainText(w.toggleHint);
      await expect(radio(page, '15%')).toHaveAttribute('aria-checked', 'true');
      await expect(radio(page, '20 zł')).toHaveAttribute('aria-checked', 'true');
      for (const name of ['10%', '20%', '10 zł', '30 zł'])
        await expect(radio(page, name)).toHaveAttribute('aria-checked', 'false');
      await expect(page.getByRole('radio', { name: w.other, exact: true })).toHaveCount(2);
      await expect(page.getByText(w.discountHint, { exact: true })).toBeVisible();
      await expect(page.getByText(w.rewardHint, { exact: true })).toBeVisible();
      const counters = page.getByTestId('referral-counters');
      await expect(counters).toContainText(w.friendsCame + '7');
      await expect(counters).toContainText(w.bonusesGiven + '140 zł');
      const save = button(page, pl.happyHours.save);
      for (const part of [toggle, counters, save, page.getByRole('radiogroup').first()])
        await expectAuditTextFits(part);
      await noSideScroll(page);

      // Another chip for the discount, the salon's own number for the reward.
      await radio(page, '20%').click();
      await page.getByRole('radiogroup', { name: w.reward }).getByRole('radio').last().click();
      const own = page.getByRole('textbox', { name: w.otherReward.replace('{currency}', 'zł') });
      await expect(own).toBeVisible();
      await save.click();
      // The error is at the field; nothing was sent.
      await expect(own).toHaveAttribute('aria-invalid', 'true');
      await expect(page.getByText(w.badReward, { exact: false })).toBeVisible();
      expect(server.puts).toHaveLength(0);
      await own.fill('45,5');
      await expect(page.getByText(w.badReward, { exact: false })).toHaveCount(0);
      await save.click();
      await expect(page.getByRole('status')).toHaveText(w.saved);
      expect(server.puts).toEqual([
        { version: 3, enabled: true, friendPercent: 20, rewardGrosze: 4550 },
      ]);
      await expect(radio(page, '20%')).toHaveAttribute('aria-checked', 'true');
      await expect(own).toHaveValue('45,50');
      await noSideScroll(page);

      // The salon's own percentage, checked at its field too.
      await page.getByRole('radiogroup', { name: w.discount }).getByRole('radio').last().click();
      const percent = page.getByRole('textbox', { name: w.otherPercent, exact: true });
      await percent.fill('150');
      await save.click();
      await expect(page.getByText(w.badPercent, { exact: false })).toBeVisible();
      expect(server.puts).toHaveLength(1);
      await percent.fill('25');

      // Switched off: saved with the numbers kept, with the version just read.
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-checked', 'false');
      await save.click();
      await expect(page.getByRole('status')).toHaveText(w.saved);
      expect(server.puts[1]).toEqual({
        version: 4,
        enabled: false,
        friendPercent: 25,
        rewardGrosze: 4550,
      });

      // Back to the promotions, where promo codes are.
      await button(page, '‹ ' + pl.happyHours.title).click();
      await expect(button(page, w.title)).toBeVisible();
    });

    test('explains that salon bonuses must be switched on first', async ({ page }) => {
      const server = await open(page, { ...saved, enabled: false, loyaltyEnabled: false });
      const note = page.getByTestId('referral-needs-loyalty');
      await expect(note).toHaveText(w.needsLoyalty);
      await expectAuditTextFits(note);
      await expect(page.getByRole('switch')).toHaveCount(0);
      await expect(page.getByRole('radio')).toHaveCount(0);
      await expect(button(page, pl.happyHours.save)).toHaveCount(0);
      await noSideScroll(page);
      expect(server.puts).toHaveLength(0);
    });
  });
}

test.describe('answers of the server', () => {
  test.use({ viewport: { width: 390, height: 800 }, isMobile: true, locale: 'pl-PL' });

  test('somebody else saved meanwhile: says so and shows the fresh settings', async ({ page }) => {
    const server = await open(page, saved);
    await page.route(referral, (r) => {
      if (r.request().method() !== 'PUT') return r.fallback();
      server.settings = { ...saved, version: 9, friendPercent: 10 };
      return r.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
    });
    await radio(page, '20%').click();
    await button(page, pl.happyHours.save).click();
    await expect(page.getByRole('alert')).toHaveText(w.changed);
    await expect(radio(page, '10%')).toHaveAttribute('aria-checked', 'true');
  });

  test('bonuses were switched off meanwhile: the screen explains instead of saving', async ({
    page,
  }) => {
    const server = await open(page, { ...saved, enabled: false });
    await page.route(referral, (r) => {
      if (r.request().method() !== 'PUT') return r.fallback();
      server.settings = { ...saved, enabled: false, loyaltyEnabled: false };
      return r.fulfill({ status: 409, json: { error: { code: 'REFERRAL_NEEDS_LOYALTY' } } });
    });
    await page.getByRole('switch', { name: w.toggle, exact: true }).click();
    await button(page, pl.happyHours.save).click();
    await expect(page.getByTestId('referral-needs-loyalty')).toHaveText(w.needsLoyalty);
  });
});

/** REF_SHOTS=<folder> saves the screens shown to the owner (Russian, as on the approved picture). */
const shots = process.env.REF_SHOTS;
test.describe('in Russian, as on the approved picture', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    locale: 'ru-RU',
  });

  test('the salon screen', async ({ page }) => {
    const ru = referralWords.ru;
    const server = { settings: saved };
    await installAuditSession(page, 'owner');
    await page.clock.setFixedTime(new Date('2026-12-15T12:00:00Z'));
    await page.route(base + '/happy-hours', (r) => r.fulfill({ json: { rules: [] } }));
    await page.route(base + '/services', (r) => r.fulfill({ json: [] }));
    await page.route(referral, (r) => r.fulfill({ json: server.settings }));
    await openAuditSalon(page, url());
    await page.getByRole('tab', { name: 'Ещё', exact: true }).click();
    await button(page, 'Акции').click();
    await button(page, ru.title).click();
    await expect(page.getByRole('heading', { name: 'Приведи друга', exact: true })).toBeVisible();
    await expect(button(page, '‹ Акции')).toBeVisible();
    const toggle = page.getByRole('switch', { name: 'Клиенты приглашают друзей', exact: true });
    await expect(toggle).toContainText('у каждого клиента свой код');
    await expect(page.getByText('Скидка другу на первый визит', { exact: true })).toBeVisible();
    await expect(page.getByText('Награда тому, кто привёл', { exact: true })).toBeVisible();
    for (const name of ['10%', '15%', '20%', '10 zł', '20 zł', '30 zł'])
      await expect(radio(page, name)).toBeVisible();
    await expect(page.getByRole('radio', { name: 'Другое', exact: true })).toHaveCount(2);
    const counters = page.getByTestId('referral-counters');
    await expect(counters).toContainText('Пришли по кодам друзей7');
    await expect(counters).toContainText('Начислено бонусов140 zł');
    await expect(button(page, 'Сохранить')).toBeVisible();
    if (shots) {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `${shots}/drug-salon.png` });
    }
  });
});
