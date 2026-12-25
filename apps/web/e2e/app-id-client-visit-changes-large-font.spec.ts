import { expect, test, type Page, type Locator } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { openClientTab } from './client-tabs';
import { formatDay } from '../../mobile-client/src/format';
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
  // Measure the same node before ResizeObserver can replace the grid with a list.
  const [normal, enlarged] = await sample.evaluate((el) => {
    const normal = parseFloat(getComputedStyle(el).fontSize);
    const style = document.createElement('style');
    style.textContent = '* { -webkit-text-size-adjust: 200% !important }';
    document.head.append(style);
    return [normal, parseFloat(getComputedStyle(el).fontSize)] as const;
  });
  expect(enlarged).toBeCloseTo(normal * 2, 1);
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
      // Chromium may place a trailing space beyond the line at a wrap.
      for (const word of node.textContent.matchAll(/\S+/g)) {
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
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

test('visit changes fit at 320px with double text', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'id'));
  const date = '2099-12-10';
  const visit = {
    id: 'id',
    date,
    time: '10:00',
    start: date + 'T09:00:00Z',
    end: date + 'T09:30:00Z',
    status: 'confirmed',
    canChange: true,
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    salon: { name: 'Salon ID', slug: 'id', addressLine: 'Prosta 1', city: 'Warszawa' },
    staff: { id: 'ola', displayName: 'Aleksandra'.repeat(6) },
    service: { id: 'cut', name: 'Strzyżenie', priceGrosze: 6000, durationMinutes: 30 },
    bookAgain: { slug: 'id', serviceId: 'cut', staffId: 'ola' },
    coupons: [],
    discountGrosze: 0,
  };
  const reply = (path: string, json: unknown) =>
    page.route('**/v1/client/' + path, (route) => route.fulfill({ json }));
  await reply('me', { email: 'id@example.test', locale: 'pl' });
  await reply('me/summary', { completed: 0, salons: 0, firstVisitAt: null, spent: [] });
  await reply('me/contact', { name: null, phone: null });
  await reply('waitlist', { items: [] });
  await reply('appointments?scope=upcoming', { items: [visit] });
  await reply('appointments?scope=past', { items: [] });
  await reply('appointments/id', visit);
  await reply('appointments/id/photos', { items: [] });
  await page.goto(app.url);
  await openClientTab(page, 'visits');
  const slots = Array.from({ length: 6 }, (_, i) => ({
    date: '2099-12-1' + (i + 1),
    time: '18:45',
    start: '2099-12-1' + (i + 1) + 'T17:45:00Z',
    staffIds: ['ola'],
  }));
  await page.route('**/locations/id/availability?*', (r) => r.fulfill({ json: { slots } }));
  await button(page, '10:00 Strzyżenie, Salon ID').click();
  const v = t.visit;
  await button(page, v.move).click();
  const panel = page.getByRole('region', { name: v.moveTitle });
  const heading = panel.getByRole('heading');
  const dayButtons = slots.map((slot) => button(page, formatDay(slot.date, 'pl')));
  const dayRowOffset = () =>
    Promise.all(dayButtons.map((day) => day.evaluate((el) => el.getBoundingClientRect().top))).then(
      (tops) => Math.max(...tops) - Math.min(...tops),
    );
  expect(await dayRowOffset()).toBe(0);
  await doubleText(heading);
  await fits(heading);
  await fits(panel.getByText(visit.staff.displayName));
  await expect.poll(dayRowOffset).toBeGreaterThan(0);
  await fits(dayButtons[0]!.locator('..'));
  for (const day of dayButtons) await tap(day);
  await tap(button(page, '18:45'));
  const dialog = page.getByRole('alertdialog');
  await fits(dialog.getByText(/18:45/));
  await fits(button(page, v.moveYes));
  await button(page, v.moveYes).click({ trial: true });
  await tap(button(page, v.moveNo));
  await tap(button(page, v.moveClose));
  await tap(button(page, v.cancel));
  await fits(dialog.getByText(/10:00/));
  await fits(button(page, v.cancelYes));
  await button(page, v.cancelYes).click({ trial: true });
  await tap(button(page, v.cancelNo));
  await expect(dialog).toHaveCount(0);
});
