import { expect, test, type Page, type Locator } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import {
  missingCalendarLink,
  visitCardWords,
} from '../../mobile-client/src/screens/visitCardWords';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { openClientTab } from './client-tabs';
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

test('visit card and details fit at 200%', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'ai'));
  const date = '2099-12-10';
  const visit = {
    id: 'ai',
    date,
    time: '10:00',
    start: date + 'T09:00:00Z',
    end: date + 'T09:30:00Z',
    status: 'confirmed',
    canChange: false,
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    salon: { name: 'Salon AI', slug: 'ai', addressLine: 'Prosta 1', city: 'Warszawa' },
    staff: { id: 'ola', displayName: 'Aleksandra Kowalska' },
    service: {
      id: 'cut',
      name: 'Strzyżenie i modelowanie długich włosów',
      priceGrosze: 6000,
      durationMinutes: 30,
    },
    bookAgain: { slug: 'ai', serviceId: 'cut', staffId: 'ola' },
    coupons: [],
    discountGrosze: 0,
  };
  const reply = (path: string, json: unknown) =>
    page.route('**/v1/client/' + path, (route) => route.fulfill({ json }));
  await reply('me', { email: 'ai@example.test', locale: 'pl' });
  await reply('me/summary', { completed: 0, salons: 0, firstVisitAt: null, spent: [] });
  await reply('me/contact', { name: null, phone: null });
  await reply('waitlist', { items: [] });
  await reply('appointments?scope=upcoming', { items: [visit] });
  await reply('appointments?scope=past', {
    items: [{ ...visit, id: 'past', status: 'completed' }],
  });
  await reply('appointments/ai/calendar-link', { url: '' });
  await reply('appointments/ai', visit);
  await reply('appointments/ai/photos', { items: [] });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  await doubleText(page.getByRole('heading', { name: t.visits.title, exact: true }));

  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  await tap(tab('Minione'));
  await fits(button(page, t.visits.repeat));
  await fits(button(page, '10:00 ' + visit.service.name + ', Salon AI'));
  await tap(tab(t.visits.upcoming));
  await tap(button(page, '10:00 ' + visit.service.name + ', Salon AI'));
  const calendar = button(page, visitCardWords.pl.calendar);
  for (let i = 0; i < 2; i++) {
    await tap(calendar);
    await fits(page.getByRole('alert').filter({ hasText: missingCalendarLink.pl }));
    await expect(calendar).toBeEnabled();
  }
});

const salon = {
  slug: 'studio-bp',
  name: 'Studio Magnolia',
  addressLine: 'Jasna 12',
  postalCode: '00-001',
  city: 'Warszawa',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  languages: [],
};
const hours = [{ start: '00:00', end: '24:00' }];
async function mockSalon(page: Page) {
  const base = '**/v1/public/locations';
  await page.route(base + '?*', (route) =>
    route.fulfill({
      json: {
        items: [
          { ...salon, todayHours: hours, rating: null, distanceKm: null, priceFromGrosze: null },
        ],
        page: 1,
        pageCount: 1,
        total: 1,
        openNowCount: 1,
        specialtyCounts: {},
        languageCounts: {},
      },
    }),
  );
  const detail = base + '/' + salon.slug;
  await page.route(detail, (route) =>
    route.fulfill({
      json: {
        ...salon,
        todayHours: { date: '2026-11-24', intervals: hours },
        openingHours: [],
        categories: [],
        services: [],
        staff: [],
        photos: [],
      },
    }),
  );

  await page.route(detail + '/free-today', (r) => r.fulfill({ json: { staffIds: [] } }));
  await page.route(detail + '/reviews*', (r) => r.fulfill({ json: { enabled: false, items: [] } }));
  await page.route(detail + '/gift-vouchers/ABCD-EFGH', (r) =>
    r.fulfill({
      json: {
        code: 'ABCDEFGH',
        status: 'active',
        balanceGrosze: 1234567,
        amountGrosze: 2000000,
        currency: 'PLN',
        validUntil: '2099-12-31',
      },
    }),
  );
}

test('voucher field stays in the reduced viewport after validation at 200%', async ({ page }) => {
  await mockSalon(page);
  await page.goto(app.url);
  await button(page, homeWords('pl').search).click();
  await page
    .getByRole('article', { name: salon.name })
    .getByRole('button', { name: t.catalog.open })
    .click();
  await button(page, t.salon.voucherTitle).click();
  const code = page.getByRole('textbox', { name: t.voucherCheck.code });
  await doubleText(code);

  await code.focus();
  await page.setViewportSize({ width: 320, height: 300 });
  await expect(code).toBeInViewport({ ratio: 1 });
  await code.fill('ABC');
  await code.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: t.voucherCheck.notFound })).toContainText(
    t.voucherCheck.notFound,
  );
  await expect(code).toBeFocused();
  await expect(code).toBeInViewport({ ratio: 1 });
  await code.fill('ABCD-EFGH');
  await tap(button(page, t.voucherCheck.check));
  await page.setViewportSize({ width: 320, height: 740 });
  await fits(page.getByText(/12.345,67/));
  await fits(page.getByText(/2099/));
  await tap(button(page, t.voucherCheck.another));
  await expect(code).toHaveValue('');
  await tap(button(page, t.voucherCheck.close));
});
