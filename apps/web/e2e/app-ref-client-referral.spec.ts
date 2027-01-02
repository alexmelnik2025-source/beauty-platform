import { expect, test, type Page } from '@playwright/test';
import type { ClientLoyaltyCard } from '../../mobile-client/src/api';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { referralWords } from '../../mobile-client/src/referralWords';
import { expectAuditTextFits } from './audit-business';
import { mockBookingAccount } from './booking-account';
import { openClientTab, openWalletSalon } from './client-tabs';
import { serveApp } from './mobile-app';

/** "Poleć znajomego" inside a salon's card in "My bonuses" (owner 26.12.2026). */
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const w = referralWords.pl;
const t = DICTIONARIES.pl.bonuses;
const card = {
  organization: { id: 'gestalt', name: 'GESTALT Barbershop' },
  bookingSlug: 'gestalt-barbershop',
  enabled: true,
  mode: 'points',
  currency: 'PLN',
  balance: 65,
  lifetimeEarned: 65,
  earning: {
    stampsPerVisit: 1,
    pointsPerUnit: 0,
    spendUnitGrosze: 10000,
    minSpendGrosze: 0,
    pointsValidityDays: null,
  },
  next: null,
  rewards: [],
  tier: null,
  history: [],
  bonuses: [],
  coupons: [],
  referral: {
    code: 'ANNA7K2M',
    friendPercent: 15,
    rewardGrosze: 2000,
    friends: [
      { firstName: 'Igor', date: '2026-12-29', status: 'waiting', rewardGrosze: 2000 },
      { firstName: 'Oleg', date: '2026-12-20', status: 'rewarded', rewardGrosze: 2000 },
      { firstName: 'Marta', date: '2026-12-12', status: 'rewarded', rewardGrosze: 2000 },
      { firstName: null, date: '2026-11-30', status: 'rewarded', rewardGrosze: 1000 },
    ],
  },
} satisfies ClientLoyaltyCard;

async function open(page: Page, items: ClientLoyaltyCard[], share: 'menu' | 'none' = 'menu') {
  await page.clock.setFixedTime(new Date('2026-12-26T10:00:00Z'));
  await page.addInitScript((withMenu) => {
    const shared: unknown[] = [];
    const copied: string[] = [];
    Object.assign(window, { shared, copied });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: withMenu ? async (data: unknown) => void shared.push(data) : undefined,
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => void copied.push(text) },
    });
  }, share === 'menu');
  await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [] } }));
  await mockBookingAccount(page);
  await page.route('**/v1/client/loyalty', (r) => r.fulfill({ json: { items } }));
  await page.goto(app.url);
  await openClientTab(page, 'profile');
  await page.getByRole('tab', { name: t.tab, exact: true }).click();
  await expect(page.getByRole('heading', { name: 'GESTALT Barbershop' })).toBeVisible();
  await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
}
const shared = (page: Page) =>
  page.evaluate(() => (window as unknown as { shared: { text: string; url: string }[] }).shared);
const copied = (page: Page) =>
  page.evaluate(() => (window as unknown as { copied: string[] }).copied);
async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
}

for (const width of [320, 390]) {
  test.describe(`${width}px at 130%`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, locale: 'pl-PL' });

    test('the card: the two numbers, my code, Share and Copy, who came', async ({ page }) => {
      await open(page, [card]);
      const salon = page.getByRole('region', { name: 'GESTALT Barbershop' });
      const box = salon.getByTestId('referral-card');
      await expect(box.getByRole('heading', { name: w.title, exact: true })).toBeVisible();
      await expect(box).toContainText('Znajomy dostanie −15% na pierwszą wizytę.');
      await expect(box).toContainText(/Ty — 20\s*zł w bonusach po tej wizycie\./);
      await expect(box).toContainText(w.linkHint);
      await expect(box.getByTestId('referral-qr')).toBeVisible();
      const code = box.getByTestId('referral-code');
      await expect(code).toHaveText('ANNA7K2M');
      // The code stays on one line: it is read aloud and typed letter by letter.
      const lines = await code.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
      });
      expect(lines).toBe(1);

      const share = box.getByRole('button', { name: new RegExp('^' + w.share + ':') });
      const copy = box.getByRole('button', { name: new RegExp('^' + w.copy + ':') });
      for (const part of [box, share, copy]) await expectAuditTextFits(part);
      await share.click();
      await expect.poll(() => shared(page)).toHaveLength(1);
      const [sent] = await shared(page);
      expect(sent!.text).toBe(
        'GESTALT Barbershop: z moim kodem ANNA7K2M dostaniesz −15% na pierwszą wizytę. Umów się online:',
      );
      expect(sent!.url).toMatch(/^https?:\/\/[^/]+\/pl\/b\/gestalt-barbershop\?ref=ANNA7K2M$/);
      // The phone's own menu says the rest.
      await expect(box.getByRole('status')).toHaveCount(0);

      await copy.click();
      await expect(box.getByRole('status')).toHaveText(w.linkCopied);
      expect(await copied(page)).toEqual([sent!.url]);

      const list = salon.getByRole('list', { name: new RegExp('^' + w.friends) });
      const rows = list.getByRole('listitem');
      await expect(rows).toHaveCount(4);
      await expect(rows.nth(0)).toContainText('Igor');
      await expect(rows.nth(0)).toContainText('wizyta umówiona na 29 grudnia');
      await expect(rows.nth(0)).toContainText(w.waiting);
      await expect(rows.nth(1)).toContainText('Oleg');
      await expect(rows.nth(1)).toContainText('wizyta 20 grudnia');
      await expect(rows.nth(1)).toContainText(/\+20\s*zł/);
      await expect(rows.nth(2)).toContainText(/Martawizyta 12 grudnia\+20\s*zł/);
      // A friend whose data the salon erased: no name, the reward stays.
      await expect(rows.nth(3)).toContainText(/Znajomywizyta 30 listopada\+10\s*zł/);
      for (const row of await rows.all()) await expectAuditTextFits(row);
      // Only what the client may know about a friend.
      await expect(salon.getByTestId('referral-friends')).not.toContainText(/@|\+48|Strzyżenie/);
      await noSideScroll(page);
    });
  });
}

test.describe('other states', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, locale: 'pl-PL' });

  test('nothing is shown where the salon has it off, and no empty list before the first friend', async ({
    page,
  }) => {
    await open(page, [
      { ...card, referral: null },
      {
        ...card,
        organization: { id: 'two', name: 'Studio Dwa' },
        referral: { ...card.referral, code: 'K7QM4XTB', friends: [] },
      },
    ]);
    const off = page.getByRole('region', { name: 'GESTALT Barbershop' });
    await expect(off.getByText(/65\s*zł/)).toBeVisible();
    await openWalletSalon(page, 'GESTALT Barbershop');
    await expect(off.getByTestId('referral-card')).toHaveCount(0);
    await expect(off.getByText(w.title)).toHaveCount(0);
    await page.getByRole('button', { name: t.tab, exact: true }).click();
    await openWalletSalon(page, 'Studio Dwa');
    const on = page.getByRole('region', { name: 'Studio Dwa' });
    await expect(on.getByTestId('referral-code')).toHaveText('K7QM4XTB');
    await expect(on.getByTestId('referral-friends')).toHaveCount(0);
    await expect(page.getByText(w.friends)).toHaveCount(0);
  });

  test('without a share menu the whole text is copied; without a booking link only Copy is left', async ({
    page,
  }) => {
    await open(
      page,
      [card, { ...card, organization: { id: 'two', name: 'Studio Dwa' }, bookingSlug: null }],
      'none',
    );
    await openWalletSalon(page, 'GESTALT Barbershop');
    const box = page
      .getByRole('region', { name: 'GESTALT Barbershop' })
      .getByTestId('referral-card');
    await box.getByRole('button', { name: new RegExp('^' + w.share + ':') }).click();
    await expect(box.getByRole('status')).toHaveText(w.textCopied);
    const [text] = await copied(page);
    expect(text).toContain('ANNA7K2M');
    expect(text).toMatch(/\/pl\/b\/gestalt-barbershop\?ref=ANNA7K2M$/);
    await page.getByRole('button', { name: t.tab, exact: true }).click();
    await openWalletSalon(page, 'Studio Dwa');
    const second = page.getByRole('region', { name: 'Studio Dwa' }).getByTestId('referral-card');
    await expect(second.getByRole('button', { name: new RegExp('^' + w.share + ':') })).toHaveCount(
      0,
    );
    await expect(
      second.getByRole('button', { name: new RegExp('^' + w.copy + ':') }),
    ).toBeVisible();
  });
});

/** REF_SHOTS=<folder> saves the screen shown to the owner (Russian, as on the approved picture). */
const shots = process.env.REF_SHOTS;
test.describe('in Russian, as on the approved picture', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    locale: 'ru-RU',
  });

  test('the card with the list', async ({ page }) => {
    const ru = referralWords.ru;
    await page.clock.setFixedTime(new Date('2026-12-26T10:00:00Z'));
    await page.route('**/v1/**', (r) => r.fulfill({ json: { items: [] } }));
    await mockBookingAccount(page, 'ru');
    const friends = [
      { firstName: 'Марта', date: '2026-12-12', status: 'rewarded', rewardGrosze: 2000 },
      { firstName: 'Олег', date: '2026-12-20', status: 'rewarded', rewardGrosze: 2000 },
      { firstName: 'Игорь', date: '2026-12-29', status: 'waiting', rewardGrosze: 2000 },
    ] satisfies ClientLoyaltyCard['referral'] extends infer R
      ? NonNullable<R> extends { friends: infer F }
        ? F
        : never
      : never;
    await page.route('**/v1/client/loyalty', (r) =>
      r.fulfill({ json: { items: [{ ...card, referral: { ...card.referral, friends } }] } }),
    );
    await page.goto(app.url);
    await openClientTab(page, 'profile');
    await page.getByRole('tab', { name: DICTIONARIES.ru.bonuses.tab, exact: true }).click();
    const salon = page.getByRole('region', { name: 'GESTALT Barbershop' });
    const box = salon.getByTestId('referral-card');
    await expect(box.getByRole('heading', { name: 'Приведи друга', exact: true })).toBeVisible();
    await expect(box).toContainText(/Друг получит −15\s*% на первый визит\./);
    await expect(box).toContainText(/Вы — 20\s*zł бонусами после этого визита\./);
    await expect(box).toContainText(ru.link);
    await expect(box.getByTestId('referral-code')).toHaveText('ANNA7K2M');
    await expect(box.getByRole('button', { name: /^Поделиться:/ })).toBeVisible();
    await expect(box.getByRole('button', { name: /^Копировать:/ })).toBeVisible();
    const rows = salon
      .getByRole('list', { name: new RegExp('^' + ru.friends) })
      .getByRole('listitem');
    await expect(rows.nth(0)).toContainText(/Мартавизит 12 декабря\+20\s*zł/);
    await expect(rows.nth(2)).toContainText('Игорьзапись на 29 декабряждём визита');
    if (shots) {
      await page.evaluate(() => document.fonts.ready);
      // A taller phone, so the card and the list are on one picture.
      await page.setViewportSize({ width: 390, height: 1500 });
      await rows.last().scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${shots}/drug-klient.png` });
    }
  });
});
