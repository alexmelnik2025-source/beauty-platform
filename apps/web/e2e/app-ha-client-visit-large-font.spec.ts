import { expect, test, type Page, type Locator } from '@playwright/test';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { openClientTab, openVisitsSignIn } from './client-tabs';
import { serveApp } from './mobile-app';

let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });
test.beforeEach(async ({ page }) => {
  await page.route('**/v1/**', (r) =>
    r.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } }),
  );
});
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function doubleText(sample: Locator) {
  await expect(sample).toBeVisible();
  const size = () => sample.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const normal = await size();
  await sample.page().addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
  expect(await size()).toBeCloseTo(normal * 2, 1);
}

async function fits(item: Locator) {
  await item.scrollIntoViewIfNeeded();
  await expect(item).toBeInViewport({ ratio: 1 });
  const issue = await item.evaluate((el) => {
    const box = el.getBoundingClientRect();
    if (
      innerWidth !== 320 ||
      document.documentElement.scrollWidth !== 320 ||
      box.left < -1 ||
      box.right > 321
    )
      return 'page width';
    if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
      return 'clipped content';
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const lines: DOMRect[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim()) continue;
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) {
        if (
          line.left < box.left - 1 ||
          line.right > box.right + 1 ||
          line.top < box.top - 1 ||
          line.bottom > box.bottom + 1 ||
          lines.some(
            (other) =>
              other.left < line.right - 1 &&
              other.right > line.left + 1 &&
              other.top < line.bottom - 1 &&
              other.bottom > line.top + 1,
          )
        )
          return node.textContent;
        lines.push(line);
      }
    }
    return null;
  });
  expect(issue, item.toString()).toBeNull();
}
async function tap(item: Locator) {
  await fits(item);
  const box = (await item.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await item.click();
}

test('focused sign-in fields stay visible with a reduced viewport at 200%', async ({ page }) => {
  await page.route('**/v1/client/auth/code', (r) =>
    r.fulfill({ json: { codeExpiresAt: new Date(Date.now() + 600000).toISOString() } }),
  );
  await page.goto(app.url);
  await openVisitsSignIn(page);
  const email = page.getByRole('textbox', { name: t.signIn.email });
  await doubleText(email);
  await fits(page.getByText(t.signIn.subtitle, { exact: true }));
  await email.fill('client@example.test');
  await page.setViewportSize({ width: 320, height: 360 });
  await expect(email).toBeInViewport({ ratio: 1 });
  await tap(button(page, t.signIn.sendCode));
  const code = page.getByRole('textbox', { name: t.signIn.code });
  await page.setViewportSize({ width: 320, height: 740 });
  await code.fill('123456');
  await page.setViewportSize({ width: 320, height: 360 });
  await expect(code).toBeInViewport({ ratio: 1 });
  await fits(code);
  await page.setViewportSize({ width: 320, height: 740 });
  await fits(page.getByText(/client@example.test/));
  await fits(button(page, t.signIn.confirm));
  await fits(button(page, t.signIn.resend));
  await tap(button(page, t.signIn.otherEmail));
  await expect(email).toBeVisible();
});

test('cancelled visit and product transfer fit at 200%', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ai'));
  const date = '2025-12-10';
  const visit = {
    id: 'ai',
    date,
    time: '10:00',
    start: date + 'T09:00:00Z',
    end: date + 'T09:30:00Z',
    status: 'cancelled',
    canChange: false,
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    salon: { name: 'Salon AI', slug: 'ai', addressLine: 'Prosta 1', city: 'Warszawa' },
    staff: { id: 'ola', displayName: 'Aleksandra Kowalska' },
    service: { id: 'cut', name: 'Strzyżenie', priceGrosze: 6000, durationMinutes: 30 },
    bookAgain: { slug: 'ai', serviceId: 'cut', staffId: 'ola' },
    coupons: [],
    discountGrosze: 1000,
  };
  const reply = (path: string, json: unknown) =>
    page.route('**/v1/client/' + path, (route) => route.fulfill({ json }));
  await reply('me', { email: 'ai@example.test', locale: 'pl' });
  await reply('me/summary', { completed: 0, salons: 0, firstVisitAt: null, spent: [] });
  await reply('me/contact', { name: null, phone: null });
  await reply('waitlist', { items: [] });
  await reply('appointments?scope=upcoming', { items: [] });
  await reply('appointments?scope=past', { items: [visit] });
  await reply('appointments/ai', visit);
  const name = 'Odżywka regenerująca do włosów';
  await reply('appointments/ai/products', {
    currency: 'PLN',
    reservations: [
      { id: 'row', productId: 'oil', name, quantity: 2, status: 'reserved', totalGrosze: 123456 },
    ],
  });
  await reply('appointments/ai/photos', { items: [] });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await doubleText(page.getByRole('heading', { name: t.visits.title, exact: true }));
  await page.getByRole('tab', { name: visitCopy.pl.pastTab, exact: true }).click();
  await tap(button(page, '10:00 Strzyżenie, Salon AI'));
  await fits(page.getByText(visit.staff.displayName, { exact: true }));
  await fits(page.getByText(t.visits.status.cancelled, { exact: true }));
  await expect(page.getByText(t.visit.price, { exact: true })).toBeVisible();
  // Nothing is left to pay for a cancelled visit, discount or not.
  await expect(page.getByText(t.visit.toPay, { exact: true })).toHaveCount(0);
  await fits(page.getByText(name + ' × 2', { exact: true }));
  await fits(page.getByText(t.visitProducts.moveLead, { exact: true }));
  await tap(button(page, t.visitProducts.moveBook));
  await expect(page.getByTestId('move-products')).toBeHidden();
});
