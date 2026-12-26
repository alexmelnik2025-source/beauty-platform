import { expect, test, type Route } from '@playwright/test';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { pl } from '../../mobile-business/src/locales/pl';

const preview = useAuditPreview();
const words = pl.visit.rebookOffer;
for (const { width, timeout } of [
  { width: 320, timeout: false },
  { width: 390, timeout: false },
  { width: 320, timeout: true },
]) {
  test.describe(`Polish rebooking offer at ${width}px${timeout ? ' after timeout' : ''}`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    test('explains a conflict and sends only once on a double tap', async ({ page }) => {
      const date = '2026-12-08';
      await page.clock.setFixedTime(new Date(date + 'T12:00:00Z'));
      await installAuditSession(page, 'owner');
      const visit = {
        id: 'pg',
        version: 1,
        date,
        time: '12:00',
        start: date + 'T11:00:00Z',
        end: date + 'T11:30:00Z',
        status: 'no_show',
        service: { id: 'cut', name: 'Strzyżenie' },
        staff: { id: 'staff', displayName: 'Anna' },
        customer: { id: 'ewa', name: 'Ewa' },
        durationMinutes: 30,
        paidAt: null,
        priceGrosze: 10000,
      };
      const path = '**' + auditBase;
      await page.route(path + '/calendar?*', (r) =>
        r.fulfill({
          json: {
            from: date,
            location: { id: 'loc', timezone: 'Europe/Warsaw', currency: 'PLN' },
            staff: [],
            appointments: [visit],
          },
        }),
      );
      await page.route(path + '/appointments/pg', (r) => r.fulfill({ json: visit }));
      const offer = { enabled: true, available: true, sentAt: null as string | null };
      const writes: Route[] = [];
      await page.route(path + '/appointments/pg/rebook-offer', (r) => {
        if (r.request().method() === 'GET') return r.fulfill({ json: offer });
        expect(r.request().method()).toBe('POST');
        writes.push(r);
      });
      const open = async () => {
        await page.goto(preview());
        await page.getByRole('button', { name: /Ewa.*Strzyżenie/ }).click();
      };
      await open();
      if (timeout) {
        await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
      }
      const send = page.getByRole('button', { name: words.send, exact: true });
      await send.click();
      await expect.poll(() => writes.length).toBe(1);
      await writes[0]!.fulfill({ status: 409, json: { error: { code: 'FEATURE_OFF' } } });
      await expect(page.getByText(words.featureOff)).toBeVisible();
      await send.evaluate((element: HTMLElement) => {
        element.click();
        element.click();
      });
      await expect(send).toBeDisabled();
      await expect.poll(() => writes.length).toBe(2);
      offer.sentAt = date + 'T12:00:01Z';
      // The server sent the offer but the gateway timed out before confirming.
      if (timeout) await writes[1]!.fulfill({ status: 408, json: {} });
      else await writes[1]!.fulfill({ json: offer });
      await expect(page.getByText(words.sent)).toBeVisible();
      await expect(send).toHaveCount(0);
      await open();
      await expect(page.getByText(words.sent)).toBeVisible();
      await expect(send).toHaveCount(0);
      expect(writes).toHaveLength(2);
    });
  });
}
