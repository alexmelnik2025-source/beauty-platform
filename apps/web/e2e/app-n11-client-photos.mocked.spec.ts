import { expect, test } from '@playwright/test';
import type { ClientPhotoList } from '../../mobile-business/src/api';
import { pl } from '../../mobile-business/src/locales/pl';
import { clientPhotosWords } from '../../mobile-business/src/screens/clientPhotosWords';
import { finishWords } from '../../mobile-business/src/screens/finishWords';
import { auditBase, installAuditSession, openAuditSalon, useAuditPreview } from './audit-business';
import { drawnWork, fitsScreen, LOOKS, shot, tappable, textSize } from './drawn-works';
import { serveVisit, finishedVisit, VISIT_DAY } from './drawn-visit';

const preview = useAuditPreview();
const words = clientPhotosWords.pl;
const shared = finishWords.pl;
const client = { id: 'anna', name: 'Piotr Testowy', phone: null, email: null };
const service = {
  id: 'combo',
  name: 'Combo',
  description: null,
  durationMinutes: 45,
  bufferMinutes: 0,
  priceGrosze: 12000,
  currency: 'PLN',
  active: true,
  sortOrder: 0,
  version: 1,
  staffIds: ['staff'],
  translations: null,
};
const photo = (n: number, label: 'before' | 'after') => ({
  id: `p${n}`,
  label,
  url: `/v1/public/result-photos/p${n}?exp=1&sig=1`,
  contentType: 'image/webp',
  sizeBytes: 1,
  createdAt: '2026-12-08T12:00:00Z',
});
const visit = (
  appointmentId: string,
  day: string,
  name: string,
  photos: ClientPhotoList['visits'][number]['photos'],
) => ({
  appointmentId,
  start: `${day}T10:00:00Z`,
  service: { id: service.id, name },
  staff: { id: 'staff', displayName: 'Ola' },
  mayChange: true,
  photos,
});

for (const look of LOOKS)
  test.describe(`N11 photos of a client ${look.name}`, () => {
    test.use({ viewport: { width: look.width, height: 844 }, isMobile: true, locale: 'pl-PL' });

    test('by visits, in pairs, side by side, and the same visit again', async ({ page }) => {
      await page.addInitScript((theme) => {
        localStorage.setItem('beauty.business.theme', theme);
        localStorage.setItem('beauty.business.theme.user', theme);
      }, look.theme);
      await installAuditSession(page, 'owner');
      await serveVisit(page, () => finishedVisit);
      const hours = [{ date: VISIT_DAY, intervals: [{ start: '09:00', end: '18:00' }] }];
      await page.route('**' + auditBase + '/calendar?*', (r) =>
        r.fulfill({
          json: {
            from: VISIT_DAY,
            to: VISIT_DAY,
            staff: [{ id: 'staff', displayName: 'Ola', days: hours }],
            appointments: [],
            blocks: [],
            timeOff: [],
            location: { timezone: 'Europe/Warsaw', currency: 'PLN', slotStepMinutes: 15 },
          },
        }),
      );
      await page.route('**' + auditBase + '/staff', (r) =>
        r.fulfill({
          json: [
            { id: 'staff', displayName: 'Ola', active: true, sortOrder: 0, serviceIds: ['combo'] },
          ],
        }),
      );
      await page.route('**' + auditBase + '/availability?*', (r) =>
        r.fulfill({
          json: {
            durationMinutes: 45,
            slots: ['14:00', '15:30'].map((time) => ({
              date: VISIT_DAY,
              time,
              start: `${VISIT_DAY}T${time}:00+01:00`,
              staffIds: ['staff'],
            })),
          },
        }),
      );
      const org = '**/v1/organizations/org';
      await page.route(org + '/customers?*', (r) => r.fulfill({ json: [client] }));
      await page.route(org + '/customers/tags', (r) => r.fulfill({ json: { tags: [] } }));
      await page.route(org + '/customers/anna', (r) =>
        r.fulfill({
          json: {
            ...client,
            version: 1,
            locale: 'pl',
            tags: [],
            note: null,
            marketingConsent: null,
            visits: [],
            summary: {},
            products: { purchases: [], totals: [] },
          },
        }),
      );
      await page.route('**' + auditBase + '/services', (r) => r.fulfill({ json: [service] }));
      let visits = [
        visit('december', '2026-12-08', 'Combo', [
          photo(3, 'before'),
          photo(4, 'after'),
          photo(6, 'after'),
        ]),
        visit('november', '2026-11-05', 'Strzyżenie włosów i broda z modelowaniem', [
          photo(7, 'before'),
          photo(8, 'after'),
        ]),
        visit('october', '2026-10-02', 'Combo', [photo(5, 'after')]),
      ];
      let reads = 0;
      await page.route('**' + auditBase + '/customers/anna/result-photos', (r) => {
        reads++;
        return r.fulfill({ json: { visits } });
      });
      const erased: string[] = [];
      await page.route('**' + auditBase + '/appointments/*/result-photos', (r) => {
        expect(r.request().method()).toBe('DELETE');
        const id = r.request().url().split('/').at(-2)!;
        erased.push(id);
        visits = visits.filter((one) => one.appointmentId !== id);
        return r.fulfill({ status: 204 });
      });
      await page.route('**/v1/public/result-photos/*', (r) =>
        r.fulfill({
          contentType: 'image/svg+xml',
          body: drawnWork(Number(/p(\d+)/.exec(r.request().url())![1])),
        }),
      );
      const button = (name: string | RegExp) =>
        page.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name });
      const pictures = page.getByRole('img', { name: /^(Przed|Po) · / });

      await openAuditSalon(page, preview());
      await page.getByRole('tab', { name: pl.clients.open, exact: true }).click();
      await button(`${pl.clients.card}: ${client.name}`).click();
      const open = button(shared.photos);
      await textSize(page, look, open);
      // Nothing is read until somebody asks for the photos.
      expect(reads).toBe(0);
      await open.click();
      await expect(page.getByText(shared.private, { exact: true })).toBeVisible();
      await expect(pictures).toHaveCount(6);
      const repeat = button(`${words.repeat} · 8 grudnia 2026`);
      await tappable(repeat, button(words.beforeAfter), button(words.compare));
      await fitsScreen(page);
      await shot(page, 'n11-photos', look);

      await button(words.beforeAfter).click();
      await expect(pictures).toHaveCount(5);
      await fitsScreen(page);
      await shot(page, 'n11-pairs', look);

      await button(words.compare).click();
      await expect(page.getByText(words.two, { exact: true })).toBeVisible();
      await page.getByRole('checkbox', { name: /^2\. Po · 8 grudnia/ }).click();
      await page.getByRole('checkbox', { name: /^6\. Po · 2 października/ }).click();
      await expect(page.getByTestId('compared').getByRole('img')).toHaveCount(2);
      await fitsScreen(page);
      await shot(page, 'n11-compare', look);

      // The client withdrew the consent for one visit.
      await button(pl.navigation.all).click();
      await button(`${words.withdrawn} · 2 października 2026`).click();
      await expect(page.getByText(words.ask, { exact: true })).toBeVisible();
      expect(erased).toEqual([]);
      await shot(page, 'n11-withdraw', look);
      await button(pl.visit.yes).click();
      await expect(pictures).toHaveCount(5);
      expect(erased).toEqual(['october']);

      // A new booking with the same service and specialist; the salon chooses the time.
      const asked = page.waitForRequest((r) => r.url().includes('/availability?'));
      await repeat.click();
      await expect(page.getByRole('heading', { name: pl.newVisit.title })).toBeVisible();
      const query = new URL((await asked).url()).searchParams;
      expect(query.get('serviceId')).toBe('combo');
      expect(query.get('staffId')).toBe('staff');
      expect(query.toString()).toContain(VISIT_DAY);
      await expect(page.getByText(client.name).first()).toBeVisible();
      await shot(page, 'n11-again', look);
    });
  });
