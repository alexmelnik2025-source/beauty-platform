import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { mapWords } from '../../mobile-client/src/mapWords';
import { homeWords } from '../../mobile-client/src/screens/homeWords';
import { serveApp } from './mobile-app';

const salon = (slug: string, name: string, latitude: number, longitude: number) => ({
  slug,
  name,
  latitude,
  longitude,
  addressLine: 'Jasna 12',
  postalCode: '00-001',
  city: 'Warszawa',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  languages: [],
  todayHours: [],
  rating: null,
  distanceKm: null,
  priceFromGrosze: null,
});
const items = [
  salon('magnolia', 'Studio Magnolia', 52.2297, 21.0122),
  salon('iris', 'Studio Iris', 52.2, 20.95),
];
const pixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64',
);
const t = DICTIONARIES.pl;
const words = mapWords('pl');
let app: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  app = await serveApp('mobile-client');
});
test.afterAll(() => app?.server.close());
test.use({ locale: 'pl', viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });

const pin = (page: Page, name: string) =>
  page.getByRole('button', { name: fill(t.catalog.marker, { name }), exact: true });
const box = async (page: Page, name: string) => (await pin(page, name).boundingBox())!;

async function openMap(page: Page) {
  await page.route('https://tile.openstreetmap.org/**', (route) =>
    route.fulfill({ contentType: 'image/png', body: pixel }),
  );
  await page.route('**/v1/public/locations?**', (route) =>
    route.fulfill({
      json: {
        items,
        page: 1,
        total: 2,
        pageCount: 1,
        specialtyCounts: {},
        languageCounts: {},
        openNowCount: 0,
      },
    }),
  );
  await page.goto(app.url);
  await page.getByRole('button', { name: homeWords('pl').search, exact: true }).click();
  await page.getByRole('button', { name: t.catalog.viewMap, exact: true }).click();
  await expect(pin(page, 'Studio Magnolia')).toBeVisible();
  const map = (await page.getByRole('region', { name: t.catalog.mapTitle }).boundingBox())!;
  return { x: map.x + map.width / 2, y: map.y + map.height / 2 };
}

type Point = { x: number; y: number };
async function touch(page: Page, steps: Point[][]) {
  const cdp = await page.context().newCDPSession(page);
  for (const [i, touchPoints] of steps.entries())
    await cdp.send('Input.dispatchTouchEvent', {
      type: i === 0 ? 'touchStart' : 'touchMove',
      touchPoints,
    });
  // The fingers rest before they lift: after a fling the browser swallows the next tap.
  await page.waitForTimeout(150);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: steps.at(-1)! });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test('one finger moves the map with its pins, even from a pin, and a tap still opens a salon', async ({
  page,
}) => {
  const middle = await openMap(page);
  const before = await box(page, 'Studio Magnolia');
  await touch(
    page,
    [0, 10, 20, 30, 40].map((d) => [{ x: middle.x + d, y: middle.y - d / 2 }]),
  );
  await expect
    .poll(async () => Math.round((await box(page, 'Studio Magnolia')).x - before.x))
    .toBe(40);
  expect(Math.round((await box(page, 'Studio Magnolia')).y - before.y)).toBe(-20);

  const start = await box(page, 'Studio Iris');
  const at = { x: start.x + 22, y: start.y + 22 };
  await touch(
    page,
    [0, 10, 20, 30].map((d) => [{ x: at.x + d, y: at.y }]),
  );
  await expect.poll(async () => Math.round((await box(page, 'Studio Iris')).x - start.x)).toBe(30);
  await expect(page.getByRole('region', { name: 'Studio Iris', exact: true })).toHaveCount(0);

  await pin(page, 'Studio Iris').tap();
  await expect(page.getByRole('region', { name: 'Studio Iris', exact: true })).toBeVisible();
});

for (const [what, dx, dy, roll] of [
  ['rolls a little', 22, 22, 11],
  ['lands beside the pin', 48, 22, 0],
] as const)
  test('a quick tap that ' + what + ' still opens the salon', async ({ page }) => {
    await openMap(page);
    const start = await box(page, 'Studio Iris');
    const at = { x: start.x + dx, y: start.y + dy };
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    if (roll)
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: at.x + roll, y: at.y }],
      });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.getByRole('region', { name: 'Studio Iris', exact: true })).toBeVisible();
  });

test('a tap away from every pin opens nothing', async ({ page }) => {
  await openMap(page);
  const start = await box(page, 'Studio Iris');
  await page.touchscreen.tap(start.x + 22, start.y - 60);
  await page.waitForTimeout(300);
  await expect(page.getByRole('region', { name: 'Studio Iris', exact: true })).toHaveCount(0);
});

test('two fingers and the buttons zoom the map', async ({ page }) => {
  const middle = await openMap(page);
  const gap = async () =>
    Math.abs((await box(page, 'Studio Magnolia')).x - (await box(page, 'Studio Iris')).x);
  const before = await gap();
  await page.getByRole('button', { name: words.zoomOut, exact: true }).tap();
  await expect.poll(async () => Math.abs((await gap()) - before / 2)).toBeLessThan(1);
  await touch(
    page,
    [30, 40, 50, 60].map((d) => [
      { x: middle.x - d, y: middle.y },
      { x: middle.x + d, y: middle.y },
    ]),
  );
  await expect.poll(async () => Math.abs((await gap()) - before)).toBeLessThan(1);
  await page.getByRole('button', { name: words.zoomIn, exact: true }).tap();
  await expect.poll(async () => Math.abs((await gap()) - before * 2)).toBeLessThan(1);
});

test('shows where the client is and returns to them', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 52.21, longitude: 20.98 });
  const middle = await openMap(page);
  const me = page.getByRole('img', { name: words.here });
  await expect(me).toBeInViewport();
  await touch(
    page,
    [0, 60, 120, 180, 240].map((d) => [{ x: middle.x - 120 + d, y: middle.y }]),
  );
  await page.getByRole('button', { name: words.locate, exact: true }).tap();
  await expect
    .poll(async () => {
      const dot = (await me.boundingBox())!;
      return Math.hypot(dot.x + dot.width / 2 - middle.x, dot.y + dot.height / 2 - middle.y);
    })
    .toBeLessThan(1);
  await page.screenshot({ path: 'e2e/screenshots/map-me.png' });
});

test('says when the location is refused and keeps the map', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'geolocation', {
      value: {
        getCurrentPosition(_ok: unknown, fail: (reason: unknown) => void) {
          fail({ code: 1 });
        },
      },
    }),
  );
  await openMap(page);
  await page.getByRole('button', { name: words.locate, exact: true }).tap();
  await expect(page.getByRole('alert')).toHaveText(t.catalog.locationFailed);
  await expect(pin(page, 'Studio Magnolia')).toBeVisible();
});
