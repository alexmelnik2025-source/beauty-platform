import { expect, test, type Page } from '@playwright/test';
import type { ClientAppointment, VisitProducts } from '../../mobile-client/src/api';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { orderWords } from '../../mobile-client/src/screens/orderWords';
import { visitCardWords } from '../../mobile-client/src/screens/visitCardWords';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

/** The simplified card of an upcoming visit: one top card, one payment card, wishes on a page. */
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const visit: ClientAppointment = {
  id: 'v1',
  salon: {
    slug: 'gestalt',
    name: 'GESTALT BARBERSHOP',
    addressLine: 'ul. Łopuszańska 57/U1',
    city: 'Warszawa',
    postalCode: '02-232',
    state: null,
    phone: '+48453354786',
  },
  service: { id: 'cut', name: 'Włosy i broda', durationMinutes: 80, priceGrosze: 20000 },
  staff: { id: 'ilian', displayName: 'Ilian' },
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  status: 'confirmed',
  date: '2026-12-28',
  time: '17:00',
  start: '2026-12-28T16:00:00Z',
  end: '2026-12-28T17:20:00Z',
  changeableUntil: '2026-12-28T14:00:00Z',
  canChange: true,
  awaitingApproval: false,
  wishQuestions: { mood: true, drinks: ['coffee', 'tea', 'water'], note: true },
  canChangeWishes: true,
  wishes: { mood: 'quiet', drink: 'coffee', note: null },
  bookAgain: { slug: 'gestalt', serviceId: 'cut', staffId: 'ilian' },
  coupons: [],
  discountGrosze: 0,
  reservedBonusGrosze: 0,
  paidBonusGrosze: 0,
  canRate: false,
};
const coupon = {
  id: 'c1',
  code: 'TEN',
  name: 'Скидка 10%',
  kind: 'discount_percent' as const,
  discountPercent: 10,
  version: 1,
  discountGrosze: 2000,
};
const products: VisitProducts = {
  canChange: true,
  currency: 'PLN',
  totalGrosze: 0,
  reservations: [],
  available: [
    { id: 'wax', name: 'Wax', brand: null, priceGrosze: 4500, photoId: null, available: true },
  ],
};

type Locale = keyof typeof DICTIONARIES;
/** A small stand-in for the server: the visit keeps what the client changes. */
async function openVisit(
  page: Page,
  options: {
    visit?: Partial<ClientAppointment>;
    locale?: Locale;
    coupon?: boolean;
    bonus?: number;
    products?: Partial<VisitProducts>;
    large?: boolean;
  } = {},
) {
  const locale = options.locale ?? 'ru';
  let state: ClientAppointment = { ...visit, ...options.visit };
  const writes: { path: string; body: unknown }[] = [];
  const current = () => ({
    ...state,
    ...(state.status === 'confirmed' && !state.reservedBonusGrosze && options.bonus
      ? { availableBonusGrosze: options.bonus }
      : {}),
  });
  await page.clock.setFixedTime(new Date('2026-12-25T10:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'simple'));
  await page.route('**/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/v1/client/', '');
    const json = (body: unknown) => route.fulfill({ json: body });
    if (request.method() !== 'GET') writes.push({ path, body: request.postDataJSON() });
    if (path === 'me') return json({ email: 'a@example.test', locale });
    if (path === 'appointments/v1/products/used')
      return json({ currency: 'PLN', nextVisit: null, rebook: null, products: [] });
    if (path === 'me/summary')
      return json({ completed: 1, salons: 1, firstVisitAt: null, spent: [] });
    if (path === 'waitlist') return json({ items: [] });
    if (path === 'appointments') {
      const past = state.status !== 'confirmed';
      return json({
        items: past === (url.searchParams.get('scope') === 'past') ? [current()] : [],
      });
    }
    if (path === 'appointments/v1') return json(current());
    if (path === 'appointments/v1/photos') return json({ items: [], deleteAfter: null });
    if (path === 'appointments/v1/products') return json({ ...products, ...options.products });
    if (path === 'appointments/v1/coupons' && request.method() === 'GET') {
      const used = state.coupons.length > 0;
      return json({
        tier: null,
        applied: used ? [coupon] : [],
        available: used || !options.coupon ? [] : [{ ...coupon, expiresAt: null, problem: null }],
      });
    }
    if (path === 'appointments/v1/coupons') {
      state = { ...state, coupons: [coupon], discountGrosze: 2000 };
      return json(current());
    }
    if (path === 'appointments/v1/coupons/c1/remove') {
      state = { ...state, coupons: [], discountGrosze: 0 };
      return json(current());
    }
    if (path === 'appointments/v1/bonus') {
      state = { ...state, reservedBonusGrosze: request.postDataJSON().amountGrosze };
      return json(current());
    }
    if (path === 'appointments/v1/wishes') {
      state = { ...state, wishes: request.postDataJSON() };
      return json(current());
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  const t = DICTIONARIES[locale];
  if (options.large)
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  if (state.status !== 'confirmed')
    await page.getByRole('tab', { name: visitCopy[locale].pastTab, exact: true }).click();
  await page.getByRole('button', { name: /^17:00 / }).click();
  return { t, words: visitCardWords[locale], writes };
}

const total = (page: Page, words: { toPay: string }) =>
  page.getByText(words.toPay, { exact: true }).locator('..');

test('shows when, where and both rows of actions on the first screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { t, words } = await openVisit(page, { coupon: true, bonus: 3000 });
  await expect(page.getByRole('heading', { level: 1 }).last()).toHaveText(
    '17:00 · понедельник, 28 декабря',
  );
  await expect(page.getByText('Włosy i broda · Ilian · 80 мин', { exact: true })).toBeVisible();
  await expect(page.getByText(/^Изменить или отменить до 28 дек\.?, 15:00$/)).toBeVisible();
  for (const name of [
    t.visit.share,
    t.visit.move,
    t.visit.cancel,
    words.route,
    `${words.call} +48453354786`,
    words.calendar,
  ]) {
    const button = page.getByRole('button', { name, exact: true });
    await expect(button).toBeInViewport({ ratio: 1 });
    const box = (await button.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  }
  await expect(page.getByRole('button', { name: t.visit.cancel, exact: true })).toHaveText(
    orderWords.ru.cancel,
  );
  await expect(page.getByText(t.visits.status.confirmed, { exact: true })).toHaveCount(0);
  await expect(page.getByText(t.visit.bookAgain, { exact: true })).toHaveCount(0);
});

test('coupon and bonus switches change the sum to pay', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { words, writes } = await openVisit(page, { coupon: true, bonus: 3000 });
  await expect(total(page, words)).toContainText(/200\szł/);
  const couponSwitch = page.getByRole('switch', { name: /^Купон 10\s?%/ });
  const bonusSwitch = page.getByRole('switch', { name: /^Мои бонусы/ });
  await expect(couponSwitch).not.toBeChecked();
  await expect(bonusSwitch).not.toBeChecked();
  expect((await couponSwitch.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await couponSwitch.click();
  await expect(couponSwitch).toBeChecked();
  await expect(total(page, words)).toContainText(/180\szł/);
  await expect(bonusSwitch).toBeEnabled();
  await bonusSwitch.click();
  await expect(bonusSwitch).toBeChecked();
  await expect(total(page, words)).toContainText(/150\szł/);
  await couponSwitch.click();
  await expect(couponSwitch).not.toBeChecked();
  await expect(total(page, words)).toContainText(/170\szł/);
  expect(writes).toEqual([
    { path: 'appointments/v1/coupons', body: { couponId: 'c1' } },
    { path: 'appointments/v1/bonus', body: { amountGrosze: 3000 } },
    { path: 'appointments/v1/coupons/c1/remove', body: null },
  ]);
});

test('products put aside are part of what is paid at the salon', async ({ page }) => {
  const { t, words } = await openVisit(page, {
    products: {
      totalGrosze: 4500,
      reservations: [
        {
          id: 'r',
          productId: 'wax',
          name: 'Wax',
          status: 'reserved',
          quantity: 1,
          unitPriceGrosze: 4500,
          totalGrosze: 4500,
          photoId: null,
          createdAt: '2026-12-20T10:00:00Z',
        },
      ],
    },
  });
  await expect(total(page, words)).toContainText(/245\szł/);
  await expect(page.getByTestId('visit-payment')).toContainText(t.visitProducts.title);
});

test('wishes open on their own page and are never dropped without a question', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { t, words, writes } = await openVisit(page);
  const row = (summary: string) =>
    page.getByRole('button', { name: `${words.wishes}: ${summary}`, exact: true });
  const back = page.getByRole('button', { name: t.visit.back, exact: true });
  const question = page.getByRole('alertdialog', { name: words.unsaved });
  const tea = page.getByRole('button', { name: `🍵 ${t.wishStep.drink.tea}`, exact: true });
  const save = page.getByRole('button', { name: words.save, exact: true });

  await row('Кофе, в тишине').click();
  await expect(page.getByRole('heading', { name: t.wishStep.title })).toHaveCount(1);
  await expect(save).toBeDisabled();
  await back.click();
  await expect(question).toHaveCount(0);

  await row('Кофе, в тишине').click();
  await tea.click();
  await expect(save).toBeEnabled();
  await back.click();
  await expect(question).toBeInViewport({ ratio: 1 });
  await question.getByRole('button', { name: words.discard }).click();
  expect(writes).toEqual([]);

  await row('Кофе, в тишине').click();
  await expect(tea).toHaveAttribute('aria-pressed', 'false');
  await tea.click();
  await back.click();
  await question.getByRole('button', { name: words.save }).click();
  await expect(row('Чай, в тишине')).toBeVisible();
  await expect(page.getByRole('status')).toHaveText(t.wishStep.saved);
  expect(writes).toEqual([
    { path: 'appointments/v1/wishes', body: { mood: 'quiet', drink: 'tea', note: null } },
  ]);
});

test('a bare salon and visit leave nothing empty', async ({ page }) => {
  const { t, words } = await openVisit(page, {
    visit: {
      salon: { ...visit.salon, phone: null, addressLine: '', city: '' },
      wishQuestions: { mood: false, drinks: [], note: false },
      wishes: { mood: null, drink: null, note: null },
    },
    products: { available: [] },
  });
  await expect(total(page, words)).toContainText(/200\szł/);
  await expect(page.getByRole('switch')).toHaveCount(0);
  for (const name of [words.route, words.call, words.wishes])
    await expect(page.getByRole('button', { name: new RegExp(`^${name}`) })).toHaveCount(0);
  await expect(page.getByRole('button', { name: words.calendar, exact: true })).toBeVisible();
  await expect(page.getByText(t.visitProducts.title)).toHaveCount(0);
});

test('a visit the salon has not accepted yet says so; a late one keeps its reason', async ({
  page,
}) => {
  const { t, words } = await openVisit(page, {
    coupon: true,
    visit: {
      awaitingApproval: true,
      canChange: false,
      coupons: [coupon],
      discountGrosze: 2000,
    },
  });
  await expect(page.getByText(`⏳ ${t.visits.waiting}`, { exact: true })).toBeVisible();
  await expect(page.getByText(t.visit.tooLateHint, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: t.visit.move })).toHaveCount(0);
  // The coupon stays in the sum, but it can no longer be taken off.
  await expect(page.getByTestId('visit-payment')).toContainText(/Купон 10\s?%/);
  await expect(page.getByRole('switch')).toHaveCount(0);
  await expect(total(page, words)).toContainText(/180\szł/);
});

for (const status of ['completed', 'cancelled', 'no_show'] as const)
  test(`a ${status} visit keeps its status and booking again`, async ({ page }) => {
    const { t } = await openVisit(page, {
      visit: { status, canChange: false, canChangeWishes: false },
      products: { canChange: false, available: [] },
    });
    await expect(page.getByRole('heading', { name: 'Włosy i broda' })).toBeVisible();
    await expect(page.getByText(t.visits.status[status], { exact: true }).last()).toBeVisible();
    await expect(page.getByRole('button', { name: t.visit.bookAgain, exact: true })).toBeVisible();
    await expect(page.getByText(`${t.visitProducts.title}: 0`)).toHaveCount(0);
    await expect(page.getByTestId('visit-payment')).toHaveCount(0);
  });

test.describe('narrow phone', () => {
  test.use({ isMobile: true, viewport: { width: 320, height: 640 } });
  for (const locale of ['pl', 'uk', 'ru', 'en', 'tr', 'sq'] as const)
    test(`fits 320 px at normal and 200% text in ${locale}`, async ({ page }) => {
      for (const large of [false, true]) {
        const { words, t } = await openVisit(page, { locale, coupon: true, bonus: 3000, large });
        await expect(page.getByRole('switch')).toHaveCount(2);
        const cut = () =>
          page.evaluate(() =>
            [...document.querySelectorAll<HTMLElement>('[dir="auto"], button, input')]
              .filter((el) => {
                const box = el.getBoundingClientRect();
                return (
                  box.width > 1 &&
                  (box.left < 0 ||
                    box.right > innerWidth + 1 ||
                    (el.tagName === 'BUTTON' && el.scrollHeight > el.clientHeight + 1))
                );
              })
              .map((el) => el.textContent),
          );
        expect(await cut()).toEqual([]);
        const row = page.getByRole('button', { name: new RegExp(`^${words.wishes}: `) });
        await row.click();
        await expect(page.getByRole('heading', { name: t.wishStep.title })).toBeVisible();
        await page.getByRole('button', { name: `🍵 ${t.wishStep.drink.tea}`, exact: true }).click();
        await page.getByRole('button', { name: t.visit.back, exact: true }).click();
        await expect(page.getByRole('alertdialog')).toBeInViewport({ ratio: 1 });
        expect(await cut()).toEqual([]);
        await page.unrouteAll();
      }
    });
});
