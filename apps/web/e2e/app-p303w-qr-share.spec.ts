import { expect, test } from '@playwright/test';
import { pl as t } from '../../mobile-client/src/locales/pl';
import { expectFits } from './app-audit-client-fixture';
import { serveApp } from './mobile-app';

test.use({ viewport: { width: 320, height: 740 }, isMobile: true, locale: 'pl-PL' });

test('salon QR and sharing offline at 320px with double text', async ({ page }) => {
  const app = await serveApp('mobile-client');
  try {
    await page.route('**/v1/**', (r) => r.fulfill({ status: 404, json: {} }));
    await page.route('**/v1/public/locations/studio-w', (r) =>
      r.fulfill({
        json: {
          slug: 'studio-w',
          name: 'Studio W',
          city: 'Warszawa',
          addressLine: 'Polna 2',
          timezone: 'Europe/Warsaw',
          currency: 'PLN',
          categories: [],
          photos: [],
          languages: [],
          services: [],
          staff: [],
          openingHours: [],
        },
      }),
    );
    await page.goto(app.url + '/pl/b/studio-w');
    await page.getByRole('tab', { name: t.salon.about, exact: true }).click();
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const show = button(t.salon.qrShow);
    await expect(show).toBeVisible();
    const font = () =>
      page
        .getByText(t.salon.qrShow, { exact: true })
        .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const normal = await font();
    await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 200% !important }' });
    expect(await font()).toBeCloseTo(normal * 2, 1);
    await page.context().setOffline(true);
    const share = button(t.salon.shareSalon);
    for (const control of [show, share]) {
      await expectFits(control);
      const box = (await control.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    }
    await show.click();
    const qr = page.getByRole('img', { name: t.salon.qrAlt });
    await qr.scrollIntoViewIfNeeded();
    await expectFits(qr);
    const box = (await qr.boundingBox())!;
    expect(box.width).toBeGreaterThan(150);
    expect(box.height).toBeCloseTo(box.width, 0);
    const sent: string[] = [];
    await page.exposeFunction('sendShare', (text: string) => sent.push(text));
    await page.evaluate(() => {
      const send = (
        window as Window & typeof globalThis & { sendShare: (text: string) => Promise<void> }
      ).sendShare;
      Object.defineProperty(navigator, 'share', {
        value: ({ text, url }: ShareData) => send([text, url].join(' ')),
      });
    });
    await share.click();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]!.match(/\/pl\/b\/studio-w/g)).toHaveLength(1);
  } finally {
    app.server.close();
  }
});
