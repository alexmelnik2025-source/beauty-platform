import { expect, test, type Page } from '@playwright/test';
import { androidIntentLink, appDeepLink, NO_STORES } from '../lib/install-banner';

const salon = {
  slug: 'e082',
  name: 'Салон & #1',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  categories: [],
  services: [{ id: 'cut', name: 'Cut', durationMinutes: 30, priceGrosze: 5000 }],
  staff: [],
};
const now = Date.UTC(2030, 0, 1);
const day = 86400000;

async function book(page: Page) {
  await page.clock.setFixedTime(now);
  await page.route('**/v1/public/locations/e082', (route) => route.fulfill({ json: salon }));
  await page.goto('/pl/b/e082');
  const banner = page.getByTestId('install-banner');
  await banner.getByRole('button', { name: 'Zainstaluj' }).click();
  await expect(page.getByTestId('install-banner-help')).toBeVisible();
  return banner;
}

async function visits(page: Page) {
  await page.goto('/pl/c');
  await expect(page.getByLabel('E-mail', { exact: true }).first()).toBeVisible();
  return page.getByTestId('resume-booking');
}

test('a fresh browser tab does not inherit the previous visitor’s booking', async ({
  page,
  context,
}) => {
  await book(page);
  const next = await context.newPage();
  await next.clock.setFixedTime(now + 1000);
  await expect(await visits(next)).toHaveCount(0);
  await expect(await visits(page)).toContainText(salon.name);
});

test('the installed app can continue within 24 hours', async ({ page, context }) => {
  await book(page);
  const app = await context.newPage();
  await app.clock.setFixedTime(now + day - 1);
  await app.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  await expect(await visits(app)).toContainText(salon.name);
});

for (const delta of [-1000, day]) {
  test('discard outdated booking permanently at offset ' + delta, async ({ page }) => {
    await book(page);
    await page.clock.setFixedTime(now + delta);
    await expect(await visits(page)).toHaveCount(0);
    await page.clock.setFixedTime(now + 1000);
    await expect(await visits(page)).toHaveCount(0);
  });
}

test('a clock rollback cannot extend banner dismissal beyond 30 days', async ({ page }) => {
  const banner = await book(page);
  await banner.getByRole('button', { name: 'Zamknij' }).click();
  await page.clock.setFixedTime(now - day);
  await page.reload();
  await expect(banner).toBeVisible();
});

test('Android without Play and with blocked storage still shows help', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Android' });
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Blocked', 'SecurityError');
      },
    });
  });
  const banner = await book(page);
  await banner.getByRole('button', { name: 'Zamknij' }).click();
  await expect(banner).toHaveCount(0);
});

test('app links preserve special characters', () => {
  const place = { slug: salon.name, salonName: salon.name, serviceId: 'A&B', staffId: '#1' };
  const path = encodeURIComponent(salon.name) + '?service=A%26B&staff=%231';
  expect(appDeepLink(place)).toBe('beauty-client://b/' + path);
  expect(androidIntentLink(place, NO_STORES)).toBeNull();
  expect(
    androidIntentLink(place, { ...NO_STORES, playStoreUrl: 'https://example.org/' }),
  ).toContain('intent://b/' + path + '#Intent;');
});

async function cabinet(page: Page) {
  await page.route('**/v1/**', (route) => {
    const replies: Record<string, unknown> = {
      refresh: { accessToken: 'test' },
      me: {
        user: { id: 'u', name: 'Owner', emailVerified: true },
        organizations: [{ id: 'org', name: 'Studio', role: 'owner' }],
      },
      locations: [{ ...salon, id: 'loc' }],
      permissions: { me: { role: 'owner', access: 'full', permissions: {} } },
      'public-key': { publicKey: 'test' },
    };
    return route.fulfill({
      json: replies[new URL(route.request().url()).pathname.split('/').pop()!] ?? [],
    });
  });
  await page.goto('/pl/app/more');
  await expect(page.locator('main .install-app').first()).toBeVisible();
}

test('a failed worker registration does not leave push waiting forever', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Notification, 'permission', { value: 'granted' });
    Object.defineProperty(navigator, 'serviceWorker', {
      value: {
        register: async () => {
          throw new Error('registration failed');
        },
        ready: new Promise(() => {}),
      },
    });
  });
  await cabinet(page);
  await expect(page.getByText(/Ta przeglądarka nie obsługuje powiadomień/)).toBeVisible({
    timeout: 8000,
  });
});

for (const permission of ['granted', 'denied', 'default', 'unsupported'] as const) {
  test('notification state: ' + permission, async ({ page }) => {
    await page.addInitScript((state) => {
      if (state === 'unsupported') {
        Reflect.deleteProperty(window, 'PushManager');
        return;
      }
      Object.defineProperty(Notification, 'permission', { value: state });
      const registration = {
        pushManager: { getSubscription: async () => ({ toJSON: () => ({ endpoint: 'active' }) }) },
      };
      Object.defineProperty(navigator, 'serviceWorker', {
        value: { register: async () => registration, ready: Promise.resolve(registration) },
      });
    }, permission);
    const posts: string[] = [];
    page.on('request', (req) => {
      if (req.url().endsWith('/push-subscriptions') && req.method() === 'POST')
        posts.push(req.url());
    });
    await cabinet(page);
    const hint = {
      default: 'Włącz powiadomienia',
      granted: 'Wyłącz na tym urządzeniu',
      denied: 'Powiadomienia są zablokowane',
      unsupported: 'Ta przeglądarka nie obsługuje powiadomień',
    };
    await expect(page.getByText(hint[permission])).toBeVisible();
    // Resetting permission can leave the old subscription in the browser.
    if (permission !== 'granted') expect(posts).toEqual([]);
  });
}
