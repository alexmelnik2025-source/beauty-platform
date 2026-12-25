import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-client/src/i18n';
import { visitCardWords } from '../../mobile-client/src/screens/visitCardWords';
import { enlargeText } from './app-audit-client-fixture';
import { openClientTab, openVisitWishes, openVisitsSignIn } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());

async function tap(control: Locator) {
  await expect(control).toBeEnabled();
  await expect(control).toHaveAccessibleName(/\S/);
  const box = await control.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await control.click();
}

const email = 'di@example.test';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
test.beforeEach(async ({ page }) => {
  await page.clock.install();
  await page.route('**/v1/**', (r) =>
    r.fulfill({ json: { items: [], products: [], reservations: [], available: [], spent: [] } }),
  );
});

for (const [locale, width] of [
  ['uk', 320],
  ['en', 390],
] as const) {
  test.describe('DI ' + locale, () => {
    test.use({ locale, isMobile: true, viewport: { width, height: 844 } });
    test('stalled code and verification, new code after a lost response', async ({ page }) => {
      const t = DICTIONARIES[locale];
      const person = { id: 'di', email, locale };
      let sends = 0,
        checks = 0;
      let late!: Route;
      await page.route('**/v1/client/auth/code', async (r) => {
        expect(r.request().postDataJSON().email).toBe(email);
        if (++sends > 1)
          await r.fulfill({ json: { codeExpiresAt: new Date(Date.now() + 600000).toISOString() } });
      });
      await page.route('**/v1/client/auth/verify', async (r) => {
        if (++checks === 1) late = r;
        else if (checks === 2)
          await r.fulfill({ status: 400, json: { error: { code: 'INVALID_CODE' } } });
        else await r.fulfill({ json: { person, token: 'new' } });
      });
      await page.goto(app.url);
      await openVisitsSignIn(page);
      const address = page.getByRole('textbox', { name: t.signIn.email });
      await enlargeText(address, width);
      await address.fill(email);
      await tap(button(page, t.signIn.sendCode));
      await expect.poll(() => sends).toBe(1);
      await page.clock.fastForward(31000);
      await expect(address).toHaveAccessibleDescription(t.error.network);
      await expect(address).toHaveValue(email);
      await tap(button(page, t.retry));
      const code = page.getByRole('textbox', { name: t.signIn.code });
      await code.fill('123456');
      await tap(button(page, t.signIn.confirm));
      await expect.poll(() => checks).toBe(1);
      await page.clock.fastForward(31000);
      await expect(code).toHaveAccessibleDescription(t.error.network);
      await tap(button(page, t.retry));
      await expect(code).toHaveAccessibleDescription('! ' + t.signIn.badCode);
      await tap(button(page, t.signIn.resend));
      await expect(code).toHaveValue('');
      await code.fill('654321');
      await tap(button(page, t.signIn.confirm));
      await expect(code).toBeHidden();
      await late.fulfill({ json: { person, token: 'old' } });
      await page.clock.runFor(100);
      expect(await page.evaluate(() => localStorage.getItem('beauty.client.session'))).toBe('new');
      expect([sends, checks]).toEqual([3, 3]);
    });
  });
}

const base = '**/v1/client/appointments/di';
async function visitScreen(page: Page, locale: 'pl' | 'ru', width: number) {
  const past = locale === 'ru';
  const t = DICTIONARIES[locale];
  const date = past ? '2025-01-10' : '2099-01-10';
  const visit = {
    id: 'di',
    date,
    time: '10:00',
    start: date + 'T09:00:00Z',
    end: date + 'T09:30:00Z',
    status: past ? 'completed' : 'confirmed',
    canChange: !past,
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    salon: { name: 'Salon DI', slug: 'di', addressLine: 'Prosta 1', city: 'Warszawa' },
    staff: { id: 'a', displayName: 'Anna' },
    service: { id: 'cut', name: 'Cut', priceGrosze: 6000, durationMinutes: 30 },
    coupons: [],
    discountGrosze: 0,
    canChangeWishes: !past,
    wishQuestions: { note: true, drinks: [], mood: false },
    wishes: { note: '' },
  };
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'di'));
  let reads = 0;
  await page.route('**/v1/client/me', async (r) => {
    if (++reads > 1) await r.fulfill({ json: { id: 'di', email, locale } });
  });
  await page.route('**/v1/client/appointments?scope=' + (past ? 'past' : 'upcoming'), (r) =>
    r.fulfill({ json: { items: [visit] } }),
  );
  await page.route(base, (r) => r.fulfill({ json: visit }));
  await page.goto(app.url);
  await expect.poll(() => reads).toBe(1);
  await page.clock.fastForward(31000);
  await expect(page.getByText(t.error.network, { exact: true })).toBeVisible();
  await enlargeText(page.getByText(t.error.network, { exact: true }), width);
  await tap(button(page, t.retry));
  await openClientTab(page, 'visits');
  if (past) await page.getByRole('tab', { name: visitCopy[locale].pastTab, exact: true }).click();
  await tap(page.getByRole('button', { name: /10:00 Cut, Salon DI/ }));
  return visit;
}

test.describe('DI pl', () => {
  test.use({ locale: 'pl', isMobile: true, viewport: { width: 320, height: 844 } });
  test('wishes unlock and lost coupon replies reconcile both ways', async ({ page }) => {
    const t = DICTIONARIES.pl;
    const coupon = { id: 'c', name: 'DI', discountGrosze: 500 };
    let applied = false,
      writes = 0,
      wishes = 0;
    await page.route(base + '/coupons**', (r) => {
      if (r.request().method() === 'GET')
        return r.fulfill({
          json: { applied: applied ? [coupon] : [], available: applied ? [] : [coupon] },
        });
      writes++;
      if (writes > 1) applied = !applied;
      return r.abort();
    });
    const visit = await visitScreen(page, 'pl', 320);
    await page.route(base, (r) =>
      r.fulfill({
        json: { ...visit, coupons: applied ? [coupon] : [], discountGrosze: applied ? 500 : 0 },
      }),
    );
    await page.route(base + '/wishes', async (r) => {
      if (++wishes > 1) await r.fulfill({ json: { ...visit, wishes: r.request().postDataJSON() } });
    });
    await openVisitWishes(page);
    const note = page.getByRole('textbox');
    await note.fill('DI');
    await tap(button(page, visitCardWords.pl.save));
    await expect.poll(() => wishes).toBe(1);
    await page.clock.fastForward(31000);
    await expect(note).toHaveValue('DI');
    await tap(button(page, t.retry));
    await expect(page.getByText(t.wishStep.saved)).toBeVisible();
    const use = page.getByRole('switch', { name: /^Kupon: DI/ });
    await tap(use);
    await expect(page.getByText(t.error.network)).toBeVisible();
    await tap(button(page, t.retry));
    await expect(use).toBeChecked();
    await expect(use).toBeEnabled();
    await tap(use);
    await expect(use).not.toBeChecked();
    await expect(use).toBeEnabled();
    await expect(page.getByText(t.error.network)).toHaveCount(0);
    expect([writes, wishes]).toEqual([3, 2]);
  });
});

test.describe('DI ru', () => {
  test.use({ locale: 'ru', isMobile: true, viewport: { width: 390, height: 844 } });
  test('expired session during a review returns to sign-in', async ({ page }) => {
    const t = DICTIONARIES.ru;
    await page.route(base + '/review', (r) =>
      r.request().method() === 'GET'
        ? r.fulfill({ json: { canReview: true, review: null } })
        : r.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED' } } }),
    );
    await visitScreen(page, 'ru', 390);
    await tap(page.getByRole('radio').last());
    await tap(button(page, t.review.send));
    await tap(button(page, t.signIn.confirm));
    await expect(page.getByRole('textbox', { name: t.signIn.email })).toBeVisible();
  });
  test('review draft survives timeout and a late reply cannot replace the retry', async ({
    page,
  }) => {
    const t = DICTIONARIES.ru;
    let late!: Route;
    let writes = 0;
    await page.route(base + '/review', async (r) => {
      if (r.request().method() === 'GET')
        await r.fulfill({ json: { canReview: true, review: null } });
      else if (++writes === 1) late = r;
      else await r.fulfill({ json: { canReview: true, review: r.request().postDataJSON() } });
    });
    await visitScreen(page, 'ru', 390);
    const star = page.getByRole('radio').last();
    await tap(star);
    const text = page.getByRole('textbox', { name: t.review.text });
    await text.fill('Первый текст');
    await tap(button(page, t.review.send));
    await expect.poll(() => writes).toBe(1);
    await page.clock.fastForward(31000);
    await expect(star).toBeChecked();
    await expect(text).toHaveValue('Первый текст');
    await expect(button(page, t.retry)).toBeEnabled();
    await text.fill('Новый текст');
    await tap(button(page, t.review.send));
    await expect(page.getByText('Новый текст')).toBeVisible();
    await late.fulfill({ json: { canReview: true, review: { rating: 1, text: 'Первый текст' } } });
    await page.clock.runFor(100);
    await expect(page.getByText('Новый текст')).toBeVisible();
    expect(writes).toBe(2);
  });
});
