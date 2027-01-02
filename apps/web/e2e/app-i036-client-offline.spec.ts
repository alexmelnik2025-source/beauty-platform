import { expect, test } from '@playwright/test';
import type { components } from '../../../packages/api-client/src/schema';
import { fill } from '../../mobile-client/src/i18n';
import { pl } from '../../mobile-client/src/locales/pl';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 844 }, isMobile: true, locale: 'pl-PL' });

test('one connection alert for two unavailable visit photos, with independent retries', async ({
  page,
}) => {
  const app = await serveApp('mobile-client');
  try {
    const date = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    const visit = {
      id: 'i036',
      status: 'confirmed',
      discountGrosze: 0,
      date,
      time: '10:00',
      start: date + 'T10:00:00Z',
      end: date + 'T10:30:00Z',
      timezone: 'UTC',
      currency: 'PLN',
      service: { id: 'cut', name: 'Test Cut', durationMinutes: 30, priceGrosze: 7000 },
      staff: { id: 'staff', displayName: 'Ola' },
      salon: {
        slug: 'test',
        name: 'Test Salon',
        addressLine: 'Testowa 1',
        city: 'Warszawa',
        postalCode: '00-001',
        state: null,
        phone: null,
      },
      changeableUntil: date + 'T09:00:00Z',
      canChange: true,
      awaitingApproval: false,
      canChangeWishes: true,
      canRate: false,
      wishes: { mood: null, drink: null, note: null },
      wishQuestions: { mood: true, drinks: [], note: true },
      bookAgain: { slug: 'test', serviceId: 'cut', staffId: 'staff' },
      coupons: [],
    } satisfies components['schemas']['ClientAppointment'];
    const email = 'i036@example.test';
    const card = '/v1/client/appointments/' + visit.id;
    const responses: Record<string, unknown> = {
      '/v1/public/locations': {
        items: [],
        total: 0,
        page: 1,
        pageSize: 6,
        pageCount: 1,
        openNowCount: 0,
        languageCounts: {},
        specialtyCounts: {},
      },
      '/v1/client/me': {
        id: 'client',
        email,
        locale: 'pl',
        receiveVisitSummary: false,
        birthday: null,
      },
      '/v1/client/me/contact': { email, name: null, phone: null },
      '/v1/client/me/summary': { completed: 0, salons: 0, spent: [], firstVisitAt: null },
      '/v1/client/waitlist': { items: [] },
      '/v1/client/appointments': { items: [visit] },
      [card]: visit,
      [card + '/coupons']: {
        tier: null,
        applied: [],
        available: [],
      } satisfies components['schemas']['VisitCoupons'],
      [card + '/products']: {
        currency: 'PLN',
        canChange: false,
        reservations: [],
        available: [],
        totalGrosze: 0,
      },
      [card + '/photos']: {
        items: ['one', 'two'].map((id) => ({
          id,
          url: '/v1/public/photos/' + id,
          contentType: 'image/png',
          sizeBytes: 68,
          createdAt: new Date().toISOString(),
        })),
        deleteAfter: null,
      } satisfies components['schemas']['VisitPhotoList'],
    };
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'i036'));
    await page.route('**/v1/**', (r) => {
      const url = new URL(r.request().url());
      if (url.pathname.startsWith('/v1/public/photos/'))
        return url.searchParams.has('retry')
          ? r.fulfill({
              contentType: 'image/png',
              body: Buffer.from(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
                'base64',
              ),
            })
          : r.abort('connectionfailed');
      const json = responses[url.pathname];
      return json ? r.fulfill({ json }) : r.abort();
    });
    await page.goto(app.url);
    await openClientTab(page, 'visits');
    await page.getByRole('button', { name: '10:00 Test Cut, Test Salon', exact: true }).click();
    const photos = page.getByRole('region', { name: pl.wishStep.photosQ });
    const alt = (n: string) => fill(pl.wishStep.photoAlt, { n });
    const retry = (n: string) =>
      photos.getByRole('button', { name: pl.retry + ': ' + alt(n), exact: true });
    await expect(retry('1')).toBeVisible();
    await expect(retry('2')).toBeVisible();
    const alert = photos.getByRole('alert');
    await expect(alert).toHaveText([pl.error.network], { timeout: 3000 });
    const fontSize = () => alert.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const original = await fontSize();
    await page.evaluate(() => {
      for (const sheet of document.styleSheets)
        for (const rule of sheet.cssRules) {
          if (!(rule instanceof CSSStyleRule)) continue;
          for (const key of ['font-size', 'line-height']) {
            const size = rule.style.getPropertyValue(key);
            if (size.endsWith('px')) rule.style.setProperty(key, parseFloat(size) * 2 + 'px');
          }
        }
    });
    expect(await fontSize()).toBeCloseTo(original * 2, 1);
    expect(
      await alert.evaluate(
        (el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= 320,
      ),
    ).toBe(true);
    for (const n of ['1', '2']) {
      await retry(n).click();
      await expect(photos.getByRole('img', { name: alt(n) })).toBeVisible();
      await expect(alert).toHaveCount(n === '1' ? 1 : 0);
    }
  } finally {
    app.server.close();
  }
});
