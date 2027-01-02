import { expect, test, type Page } from '@playwright/test';
import type { GiftVoucher, GiftVoucherDetails } from '../../mobile-business/src/api';
import { showFor } from '../../mobile-business/src/american';
import { DICTIONARIES as SALON } from '../../mobile-business/src/i18n';
import { usCardWords as salonWords } from '../../mobile-business/src/usGiftCards';
import type { ClientVoucher } from '../../mobile-client/src/api';
import { DICTIONARIES as CLIENT } from '../../mobile-client/src/i18n';
import { usCardWords as clientWords } from '../../mobile-client/src/screens/voucher/usCardWords';
import { walletWords } from '../../mobile-client/src/screens/walletWords';
import { auditBase, installAuditSession, salon, useAuditPreview } from './audit-business';
import { mockBookingAccount } from './booking-account';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

/**
 * Gift cards of a salon in the USA on the narrowest phone: no date anywhere, and the small rest
 * given in cash. CARD_SHOTS=<folder> saves the pictures shown to the owner.
 */
const shots = process.env.CARD_SHOTS;
const phone = { viewport: { width: 320, height: 740 }, isMobile: true, hasTouch: true };
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};
const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).filter({ visible: true });
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The amount is written the way of each language, so only the words around it are compared. */
const withAmount = (text: string) =>
  new RegExp(`^${text.split('{amount}').map(escaped).join('.*4[.,]02.*')}$`);

/** Nothing scrolls sideways, and every label of a button stays inside it. */
async function expectFits(page: Page) {
  const wrong = await page.evaluate(() => {
    const found: string[] = [];
    if (document.documentElement.scrollWidth > innerWidth) found.push('the page');
    for (const el of document.querySelectorAll<HTMLElement>('[role=button]')) {
      if (!el.checkVisibility({ visibilityProperty: true })) continue;
      const box = el.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el);
      for (const line of range.getClientRects())
        if (line.width && (line.left < box.left - 1 || line.right > box.right + 1))
          found.push(el.textContent ?? '');
      if (box.right > innerWidth + 1) found.push(el.textContent ?? '');
    }
    return found;
  });
  expect(wrong).toEqual([]);
}

test.describe('salon app', () => {
  const url = useAuditPreview();
  const list = auditBase + '/gift-vouchers';
  const card = {
    id: 'card',
    code: 'ABCD1234',
    status: 'active',
    soldDate: '2026-12-20',
    soldByName: 'Anna',
    recipient: 'Ann',
    note: null,
    paymentMethod: 'cash',
    cancelledAt: null,
    validUntil: null,
    amountGrosze: 8000,
    balanceGrosze: 402,
    neverExpires: true,
    cashOutGrosze: 402,
  } satisfies GiftVoucher;
  const use = {
    id: 'pay',
    amountGrosze: 7598,
    note: null,
    date: '2026-12-21',
    time: '12:00',
    byName: 'Anna',
    undoneDate: null,
    undoneByName: null,
    appointmentId: null,
  } satisfies GiftVoucherDetails['uses'][number];
  const before: GiftVoucherDetails = { voucher: card, uses: [use] };
  const { cashOutGrosze: _, ...rest } = card;
  const after: GiftVoucherDetails = {
    voucher: { ...rest, status: 'used', balanceGrosze: 0 },
    uses: [{ ...use, id: 'cash', amountGrosze: 402, cashOut: true }, use],
  };

  async function open(page: Page, t: (typeof SALON)['pl'], role: 'owner' | 'staff', us = true) {
    await installAuditSession(page, role);
    const place = us
      ? { ...salon, country: 'US', state: 'NY', currency: 'USD', timezone: 'America/New_York' }
      : salon;
    let now = before;
    await page.route('**/v1/organizations/org/locations', (r) => r.fulfill({ json: [place] }));
    await page.route('**' + auditBase, (r) => r.fulfill({ json: place }));
    await page.route('**' + list, (r) =>
      r.fulfill({
        json: {
          vouchers: [],
          activeBalanceGrosze: 0,
          expiringSoon: { until: '2027-01-20', count: 0, balanceGrosze: 0 },
        },
      }),
    );
    await page.route(`**${list}/code/ABCD1234`, (r) => r.fulfill({ json: now }));
    await page.route(`**${list}/card`, (r) => r.fulfill({ json: now }));
    const keys: (string | undefined)[] = [];
    await page.route(`**${list}/card/cash-out`, async (r) => {
      expect(r.request().postDataJSON()).toEqual({ amountGrosze: 402 });
      keys.push(r.request().headers()['idempotency-key']);
      now = after;
      // The money is written down, but the first answer never comes back.
      if (keys.length === 1) await r.abort('connectionreset');
      else await r.fulfill({ json: now });
    });
    await page.goto(url());
    await page.getByRole('tab', { name: t.navigation.more, exact: true }).click();
    await button(page, t.vouchers.open).click();
    return keys;
  }
  const find = async (page: Page, t: (typeof SALON)['pl']) => {
    await page.getByRole('textbox', { name: t.vouchers.code, exact: true }).fill('ABCD1234');
    await button(page, t.vouchers.check).click();
  };

  for (const [locale, words] of Object.entries(salonWords)) {
    test.describe(locale, () => {
      test.use({ ...phone, locale });
      // The app reads American words in a salon in the USA: the test reads the same ones.
      test.beforeEach(() => showFor('America/New_York', locale as keyof typeof salonWords, 'US'));
      test.afterEach(() => showFor('Europe/Warsaw', 'pl', 'PL'));
      test('the rest is given in cash once, even when the answer is lost', async ({ page }) => {
        const t = SALON[locale as keyof typeof salonWords];
        const keys = await open(page, t, 'owner');
        await button(page, t.vouchers.newTitle).click();
        await expect(page.getByRole('textbox', { name: t.vouchers.amount })).toBeVisible();
        await expect(page.getByRole('textbox', { name: t.vouchers.validUntilField })).toHaveCount(
          0,
        );
        await find(page, t);
        await expect(page.getByText(words.noExpiration)).toBeVisible();
        await button(page, words.payOut).scrollIntoViewIfNeeded();
        await expectFits(page);
        await shot(page, `salon-card-${locale}`);
        await button(page, words.payOut).click();
        const sheet = page.getByTestId('order-sheet');
        await expect(sheet.getByText(withAmount(words.ask))).toBeInViewport({ ratio: 1 });
        await expect(sheet.getByText(words.hint)).toBeVisible();
        const give = sheet.getByRole('button', { name: withAmount(words.yes) });
        await expect(give).toBeInViewport({ ratio: 1 });
        // It slides in from below.
        await page.waitForTimeout(400);
        await expectFits(page);
        await shot(page, `salon-ask-${locale}`);
        await give.click();
        await expect(sheet.getByRole('alert')).toBeVisible();
        await give.click();
        await expect(sheet).toHaveCount(0);
        await expect(page.getByText(withAmount(words.done))).toBeVisible();
        await expect(page.getByText(words.paidOut)).toBeVisible();
        await expect(button(page, words.payOut)).toHaveCount(0);
        expect(keys).toHaveLength(2);
        expect(keys[0]).toBeTruthy();
        expect(keys[1]).toBe(keys[0]);
        await page.getByRole('button', { name: words.undo }).first().click();
        await expect(page.getByText(withAmount(words.undoAsk))).toBeVisible();
        await expect(button(page, words.undo)).toBeVisible();
        await expectFits(page);
        await shot(page, `salon-done-${locale}`);
      });
    });
  }

  test.describe('other people and places', () => {
    test.use(phone);
    const t = SALON.pl;
    test('a specialist has no such button', async ({ page }) => {
      await open(page, t, 'staff');
      await find(page, t);
      await expect(button(page, t.vouchers.pay)).toBeVisible();
      await expect(button(page, salonWords.pl.payOut)).toHaveCount(0);
    });
    test('a salon in Poland still asks for the date', async ({ page }) => {
      await open(page, t, 'owner', false);
      await button(page, t.vouchers.newTitle).click();
      await expect(
        page.getByRole('textbox', { name: t.vouchers.validUntilField, exact: true }),
      ).toBeVisible();
    });
  });
});

test.describe('client app', () => {
  let app: Awaited<ReturnType<typeof serveApp>>;
  test.beforeAll(async () => {
    app = await serveApp('mobile-client');
  });
  test.afterAll(() => app?.server.close());
  const voucher = {
    id: 'gift',
    salonName: 'Gentlemen Studio',
    salonSlug: 'gentlemen',
    code: 'ABCD2X9K',
    amountGrosze: 8000,
    balanceGrosze: 402,
    currency: 'USD',
    validUntil: null,
    neverExpires: true,
    status: 'active',
    soldDate: '2026-12-01',
    orderId: null,
    gift: null,
    canGive: false,
    uses: [{ id: 'u', date: '2026-12-21', amountGrosze: 7598, serviceName: null }],
  } satisfies ClientVoucher & { salonSlug: string };
  const closed = {
    ...voucher,
    id: 'closed',
    code: 'ABCD7M4T',
    status: 'used' as const,
    balanceGrosze: 0,
    uses: [
      { id: 'c', date: '2026-12-22', amountGrosze: 402, serviceName: null, cashOut: true as const },
      ...voucher.uses,
    ],
  };

  for (const [locale, words] of Object.entries(clientWords)) {
    test.describe(locale, () => {
      test.use({ ...phone, locale });
      test('the wallet has no date and shows the rest given in cash', async ({ page }) => {
        const t = CLIENT[locale as keyof typeof clientWords];
        await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
        for (const path of ['appointments?scope=*', 'waitlist', 'loyalty', 'favorites'])
          await page.route('**/v1/client/' + path, (r) => r.fulfill({ json: { items: [] } }));
        await mockBookingAccount(page, locale);
        await page.route('**/v1/client/gift-vouchers', (r) =>
          r.fulfill({ json: { items: [voucher, closed], orders: [] } }),
        );
        await page.goto(app.url);
        await openClientTab(page, 'profile');
        await page.getByRole('tab', { name: t.bonuses.tab, exact: true }).click();
        await page
          .getByRole('tab', {
            name: walletWords[locale as keyof typeof clientWords].vouchers,
            exact: true,
          })
          .click();
        await expect(page.getByText(words.noExpiration)).toHaveCount(2);
        await expectFits(page);
        await shot(page, `client-${locale}`);
        await button(page, t.bonuses.showHistory).click();
        await page.getByText(words.cashOut).scrollIntoViewIfNeeded();
        await expect(page.getByText(words.cashOut)).toBeVisible();
        await expectFits(page);
        await shot(page, `client-closed-${locale}`);
      });
    });
  }
});
