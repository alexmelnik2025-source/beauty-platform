import { expect, test } from '@playwright/test';
import { openClientTab } from './client-tabs';
import { serveApp } from './mobile-app';
import { pl } from '../../mobile-client/src/locales/pl';

test.use({ viewport: { width: 320, height: 800 }, isMobile: true });
test('recovers a saved preference and a booked offer after lost replies', async ({ page }) => {
  const app = await serveApp('mobile-client');
  try {
    await page.clock.setFixedTime(new Date('2027-01-15T08:00:00Z'));
    await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'eb-test'));
    const salon = {
      slug: 'studio',
      name: 'Studio EB',
      addressLine: '',
      postalCode: '',
      city: '',
      phone: null,
      timezone: 'Europe/Warsaw',
    };
    const date = '2027-01-15';
    const offer = {
      date,
      time: '12:00',
      staffName: 'Ola',
      expiresAt: date + 'T08:15:00Z',
      needsPhone: false,
    };
    const entry = {
      id: 'slot',
      salon,
      date,
      serviceId: 'cut',
      serviceName: 'Strzyżenie',
      status: 'offered',
      offer,
    };
    const visit = {
      id: 'visit',
      salon,
      date,
      time: offer.time,
      start: date + 'T11:00:00Z',
      end: date + 'T11:30:00Z',
      timezone: salon.timezone,
      service: { id: 'cut', name: entry.serviceName, priceGrosze: 6000, durationMinutes: 30 },
      staff: { id: 'ola', displayName: 'Ola' },
      status: 'confirmed',
      currency: 'PLN',
      coupons: [],
      wishes: {},
      wishQuestions: { drinks: [] },
    };
    let exports = 0,
      writes = 0,
      checks = 0,
      confirms = 0;
    await page.route('**/v1/**', (route) => {
      const req = route.request();
      const { pathname, search } = new URL(req.url());
      if (pathname === '/v1/client/export') {
        exports++;
        return route.fulfill({ json: { exportedAt: date + 'T08:00:00Z' } });
      }
      if (pathname === '/v1/client/me') {
        if (req.method() === 'PATCH') {
          expect(req.postDataJSON()).toEqual({ receiveVisitSummary: false });
          writes++;
          return route.abort();
        }
        if (writes) checks++;
        return route.fulfill({
          json: { id: 'eb', email: 'eb@example.test', locale: 'pl', receiveVisitSummary: !writes },
        });
      }
      if (pathname === '/v1/client/waitlist/slot/confirm') {
        confirms++;
        return route.abort();
      }
      if (pathname === '/v1/client/waitlist')
        return route.fulfill({ json: { items: confirms ? [] : [entry] } });
      if (pathname === '/v1/client/appointments' && search === '?scope=upcoming' && confirms)
        return route.fulfill({ json: { items: [visit] } });
      return route.fulfill({ json: { items: [], total: 0, reservations: [], available: [] } });
    });
    await page.goto(app.url);
    await openClientTab(page, 'profile');

    const toggle = page.getByRole('switch');
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect.poll(() => checks).toBeGreaterThan(0);
    await expect(toggle).toBeEnabled();
    await expect(toggle).not.toBeChecked();
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(writes).toBe(1);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: pl.visits.downloadData }).evaluate((button) => {
      (button as HTMLElement).click();
      (button as HTMLElement).click();
    });
    expect((await download).suggestedFilename()).toBe('my-data-2027-01-15.json');
    expect(exports).toBe(1);
    await openClientTab(page, 'visits');
    await page.getByRole('button', { name: 'Potwierdź', exact: true }).click();
    await expect(page.getByRole('button', { name: '12:00 Strzyżenie, Studio EB' })).toBeVisible();
    expect(confirms).toBe(1);
  } finally {
    app.server.close();
  }
});
