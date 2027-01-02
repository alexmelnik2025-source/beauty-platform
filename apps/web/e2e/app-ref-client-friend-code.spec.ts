import { expect, test, type Page, type Route } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { promoWords } from '../../mobile-client/src/screens/booking/promoWords';
import { expectAuditTextFits } from './audit-business';
import { bookVisit, TOKEN } from './booking-done-fixture';
import { serveApp } from './mobile-app';

/**
 * "Refer a friend": the friend types the personal code into the existing promo code field at the
 * end of booking. A refusal says why under the field and the booking goes on without the discount.
 */
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

const words = promoWords.pl;
const reserve = DICTIONARIES.pl.book.reserve;
const CHECK = '**/v1/client/holds/*/promo-code';
const BOOK = '**/v1/client/holds/nz/confirm';
const refuse = (route: Route, code: string) =>
  route.fulfill({ status: 409, json: { error: { code } } });
const field = (page: Page) => page.getByRole('textbox', { name: words.title, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const footer = (page: Page) => page.getByTestId('booking-step-footer');
const money = (zl: string) => new RegExp('(^|[^0-9])' + zl + '\\s*zł');
const quote = {
  code: 'ANNA7K2M',
  currency: 'PLN',
  percent: 15,
  priceGrosze: 8000,
  discountGrosze: 1200,
  totalGrosze: 6800,
  referral: true,
};

/** The server's part: a friend's code, or the reason it is refused. */
function friendServer(page: Page, refusals: Record<string, string> = {}) {
  const server = { checks: [] as string[], bookings: [] as Record<string, unknown>[] };
  const setup = async () => {
    await page.route(CHECK, (route) => {
      const { code } = route.request().postDataJSON() as { code: string };
      const typed = code.replace(/\s/g, '').toUpperCase();
      server.checks.push(typed);
      if (refusals[typed]) return refuse(route, refusals[typed]);
      return typed === quote.code
        ? route.fulfill({ json: quote })
        : refuse(route, 'PROMO_NOT_FOUND');
    });
    await page.route(BOOK, async (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      server.bookings.push(body);
      if (!body.promoCode) return route.fallback();
      const visit = await page.evaluate(async () =>
        (await fetch('/v1/client/appointments/visit')).json(),
      );
      const { code, currency, percent, discountGrosze, referral } = quote;
      const booked = {
        ...visit,
        promoCode: { code, currency, percent, discountGrosze, referral },
        discountGrosze,
      };
      await page.route(/\/v1\/client\/appointments\/visit$/, (r) => r.fulfill({ json: booked }));
      return route.fulfill({ json: { manageToken: TOKEN, appointment: booked } });
    });
  };
  return { server, setup };
}

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
}

for (const width of [320, 390]) {
  test.describe(`${width}px at 130%`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, locale: 'pl-PL' });

    test('a friend’s code: the discount on the service before booking and after it', async ({
      page,
    }) => {
      const { server, setup } = friendServer(page);
      await bookVisit(page, app.url, {
        setup,
        before: async () => {
          await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
          await expect(footer(page)).toContainText(money('80'));
          // The code is a row of the summary: its field opens with a tap.
          await expect(field(page)).toHaveCount(0);
          await page.getByTestId('summary-code').click();
          await field(page).fill(' anna7k2m ');
          await button(page, words.apply).click();
          const applied = page.getByTestId('applied-promo');
          await expect(applied).toContainText('Kod promocyjny ANNA7K2M');
          await expect(applied).toContainText(/−15% na usługę: −12\s*zł/);
          await expect(applied).toContainText(words.friendNote);
          // Nothing about whose code it is.
          await expect(applied).not.toContainText(/Anna\b|@/);
          const price = page.getByTestId('friend-code-price');
          await expect(price).toContainText(new RegExp(words.servicePrice + '80\\s*zł'));
          await expect(price).toContainText(new RegExp(words.friendDiscount + '−12\\s*zł'));
          await expect(price).toContainText(new RegExp(words.servicePay + '68\\s*zł'));
          await expect(footer(page)).toContainText(money('68'));
          await expect(footer(page).getByText('80', { exact: true })).toHaveCSS(
            'text-decoration-line',
            'line-through',
          );
          for (const part of [applied, price]) await expectAuditTextFits(part);
          await noSideScroll(page);
          // No second field: the same one took the code.
          await expect(field(page)).toHaveCount(0);
        },
      });
      expect(server.bookings).toHaveLength(1);
      expect(server.bookings[0]!.promoCode).toEqual({
        code: 'ANNA7K2M',
        expectedTotalGrosze: 6800,
      });
      const applied = page.getByTestId('applied-promo');
      await expect(applied).toContainText('Kod promocyjny ANNA7K2M');
      await expect(applied).toContainText(words.friendNote);
      await expect(page.getByText(/^Włosy i broda · Alexandr ·/)).toContainText(money('68'));
      await noSideScroll(page);
    });

    test('a refused code says why under the field, and the booking goes on without it', async ({
      page,
    }) => {
      const { server, setup } = friendServer(page, {
        MOJKOD22: 'PROMO_OWN_CODE',
        ANNA7K2M: 'PROMO_FIRST_VISIT_ONLY',
        LEPSZY99: 'PROMO_BETTER_DISCOUNT',
      });
      await bookVisit(page, app.url, {
        setup,
        before: async () => {
          await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
          await page.getByTestId('summary-code').click();
          for (const [code, reason] of [
            ['MOJKOD22', words.ownCode],
            ['ANNA7K2M', words.firstVisitOnly],
            ['LEPSZY99', words.betterDiscount],
            ['NIEMA123', words.notFound],
          ] as const) {
            await field(page).fill(code);
            await button(page, words.apply).click();
            const alert = page.getByRole('alert');
            await expect(alert).toHaveText('! ' + reason);
            await expect(field(page)).toHaveAttribute('aria-invalid', 'true');
            await expect(field(page)).toHaveAccessibleDescription('! ' + reason);
            // Under the field, not at the top of the screen.
            // Both measured in one step: the page may still be scrolling to the message.
            const input = await field(page).elementHandle();
            const gap = await alert.evaluate(
              (message, el) =>
                message.getBoundingClientRect().top - el!.getBoundingClientRect().bottom,
              input,
            );
            expect(gap).toBeGreaterThanOrEqual(-1);
            await expectAuditTextFits(alert);
            await expect(page.getByTestId('friend-code-price')).toHaveCount(0);
            await expect(footer(page)).toContainText(money('80'));
            await expect(button(page, reserve)).toBeEnabled();
            await noSideScroll(page);
          }
          await field(page).fill('');
        },
      });
      expect(server.checks).toEqual(['MOJKOD22', 'ANNA7K2M', 'LEPSZY99', 'NIEMA123']);
      expect(server.bookings).toHaveLength(1);
      expect(server.bookings[0]).not.toHaveProperty('promoCode');
      await expect(page.getByText(/^Włosy i broda · Alexandr ·/)).toContainText(money('80'));
      await expect(page.getByTestId('applied-promo')).toHaveCount(0);
    });
  });
}

test.describe('refused at the booking itself', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, locale: 'pl-PL' });

  test('the reason and the price without the code first, then the booking', async ({ page }) => {
    const { server, setup } = friendServer(page);
    let refused = false;
    await bookVisit(page, app.url, {
      setup: async () => {
        await setup();
        await page.route(BOOK, (route) => {
          const body = route.request().postDataJSON() as Record<string, unknown>;
          if (!body.promoCode || refused) return route.fallback();
          refused = true;
          server.bookings.push(body);
          return refuse(route, 'PROMO_FIRST_VISIT_ONLY');
        });
      },
      before: async () => {
        await page.getByTestId('summary-code').click();
        await field(page).fill('ANNA7K2M');
        await button(page, words.apply).click();
        await expect(footer(page)).toContainText(money('68'));
        await button(page, reserve).click();
        const alert = page.getByRole('alert');
        await expect(alert).toContainText(words.firstVisitOnly);
        await expect(alert).toContainText(/80\s*zł/);
        await expect(footer(page)).toContainText(money('80'));
        await expect(field(page)).toHaveValue('ANNA7K2M');
        await field(page).fill('');
      },
    });
    expect(server.bookings).toHaveLength(2);
    expect(server.bookings[1]).not.toHaveProperty('promoCode');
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
  const ru = promoWords.ru;
  const shoot = async (page: Page, name: string) => {
    if (!shots) return;
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `${shots}/${name}.png` });
  };

  test('the discount in the summary, and a refusal under the field', async ({ page }) => {
    const { setup } = friendServer(page, { MOJKOD22: 'PROMO_OWN_CODE' });
    await bookVisit(page, app.url, {
      locale: 'ru',
      setup,
      before: async () => {
        await page.getByTestId('summary-code').click();
        const code = page.getByRole('textbox', { name: ru.title, exact: true });
        await code.fill('MOJKOD22');
        await button(page, ru.apply).click();
        await expect(page.getByRole('alert')).toHaveText(
          '! Это ваш собственный код: он для друзей.',
        );
        await page.getByRole('alert').scrollIntoViewIfNeeded();
        await shoot(page, 'drug-otkaz');
        await code.fill('ANNA7K2M');
        await button(page, ru.apply).click();
        const applied = page.getByTestId('applied-promo');
        await expect(applied).toContainText('Промокод ANNA7K2M');
        await expect(applied).toContainText(/−15\s*% на услугу: −12\s*zł/);
        await expect(applied).toContainText('Код друга. Скидка на первый визит в этом салоне.');
        const price = page.getByTestId('friend-code-price');
        await expect(price).toContainText(/Цена услуги80\s*zł/);
        await expect(price).toContainText(/Скидка по коду друга−12\s*zł/);
        await expect(price).toContainText(/За услугу в салоне68\s*zł/);
        await price.scrollIntoViewIfNeeded();
        await shoot(page, 'drug-zapis');
      },
    });
    await expect(page.getByTestId('applied-promo')).toContainText(
      'Код друга. Скидка на первый визит в этом салоне.',
    );
  });
});
