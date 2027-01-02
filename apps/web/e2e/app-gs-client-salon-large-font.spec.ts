import { expect, test, type Page, type Locator } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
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

test('salon sections and booking at 320px with double text', async ({ page }) => {
  const service = 'Strzyżenie i modelowanie włosów';
  const staff = 'Aleksandra Kowalska';
  const category = 'Pielęgnacja i stylizacja włosów';
  await page.route('**/v1/public/locations/studio-gs', (r) =>
    r.fulfill({
      json: {
        slug: 'studio-gs',
        name: 'Studio GS',
        city: 'Warszawa',
        timezone: 'Europe/Warsaw',
        currency: 'PLN',
        photos: [],
        languages: [],
        openingHours: [],
        categories: [{ id: 'hair', name: category }],
        services: [
          { id: 's', name: service, categoryId: 'hair', durationMinutes: 90, priceGrosze: 25000 },
        ],
        staff: [
          {
            id: 'a',
            displayName: staff,
            serviceIds: ['s'],
            specialties: [],
            languages: [],
            prices: [],
            rating: 5,
            reviewCount: 120,
          },
        ],
      },
    }),
  );
  await page.route('**/v1/public/locations/studio-gs/reviews*', (r) =>
    r.fulfill({
      json: {
        enabled: true,
        average: 5,
        count: 1,
        stars: [0, 0, 0, 0, 1],
        staff: [],
        nextBefore: null,
        items: [
          {
            id: 'r',
            rating: 5,
            text: 'Polecam',
            reply: 'Bardzo dziękujemy za opinię',
            staffId: 'a',
            staffName: staff,
            serviceName: service,
            createdAt: '2026-12-01T10:00:00Z',
          },
        ],
      },
    }),
  );
  await page.goto(app.url + '/pl/b/studio-gs');
  const heading = page.getByRole('heading', { name: 'Studio GS' });
  await doubleText(heading);
  await fits(heading);
  await fits(button(page, t.salon.back));
  await fits(button(page, t.salon.book));
  await tap(button(page, category));
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  await tap(tab('Zespół'));
  await fits(button(page, staff));
  await tap(tab('Opinie'));
  await fits(page.getByText('Bardzo dziękujemy za opinię'));
  await tap(tab('O salonie'));
  await tap(tab('Usługi'));
  await tap(button(page, service));
  // Nobody has to sign in to choose a time.
  await expect(page.getByRole('heading', { name: t.book.chooseMaster })).toBeVisible();
  await expect(page.getByRole('textbox', { name: t.signIn.email })).toHaveCount(0);
});
