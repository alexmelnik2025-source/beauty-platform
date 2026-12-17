import { expect, test } from '@playwright/test';
import { expectAuditTextFits } from './audit-business';
import { mockBookingSteps } from './booking-steps-fixture';
import { serveApp } from './mobile-app';

for (const width of [320, 390]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height: 800 }, isMobile: true, locale: 'pl-PL' });
    test('staff languages fit below the name at 130% text', async ({ page }) => {
      const client = await serveApp('mobile-client');
      try {
        const { service, staff, path } = await mockBookingSteps(page);
        await page.route('**/v1/public/locations/studio-nz', (r) =>
          r.fulfill({
            json: {
              name: 'Studio OW',
              slug: 'studio-nz',
              timezone: 'Europe/Warsaw',
              currency: 'PLN',
              city: 'Warszawa',
              categories: [],
              services: [service],
              photos: [],
              openingHours: [],
              languages: [],
              staff: [
                {
                  ...staff,
                  languages: ['en', 'be', 'ru', 'uk', 'pl'],
                },
                { ...staff, id: 'Jan', displayName: 'Jan' },
              ],
            },
          }),
        );

        for (const route of ['/pl/b/studio-nz', path]) {
          await page.goto(client.url + route);
          if (route !== path) await page.getByRole('tab', { name: 'Zespół' }).click();
          const ola = page.getByRole('button', {
            name: /^Ola, Mówi: polski, ukraiński, rosyjski, białoruski, angielski/,
          });
          const codes = ola.getByText('PL UA RU BY EN', { exact: true });
          await expect(codes).toBeVisible();
          const size = () => codes.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
          const before = await size();
          await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
          expect(await size()).toBeCloseTo(before * 1.3, 1);
          await expectAuditTextFits(codes);
          const name = (await ola.getByText('Ola', { exact: true }).boundingBox())!;
          const box = (await codes.boundingBox())!;
          expect(box.x).toBeCloseTo(name.x, 0);
          expect(box.y).toBeGreaterThanOrEqual(name.y + name.height - 1);
          await expect(ola).not.toContainText('polski');
          await expect(page.getByRole('button', { name: /^Jan/ })).not.toHaveAccessibleName(/Mówi/);
        }
      } finally {
        client.server.close();
      }
    });
  });
}
