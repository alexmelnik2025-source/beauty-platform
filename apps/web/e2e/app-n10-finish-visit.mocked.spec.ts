import { expect, test } from '@playwright/test';
import type { ResultPhotoList } from '../../mobile-business/src/api';
import { pl } from '../../mobile-business/src/locales/pl';
import { finishWords } from '../../mobile-business/src/screens/finishWords';
import { invibWords } from '../../mobile-business/src/screens/invibWords';
import { usedProductsWords } from '../../mobile-business/src/screens/usedProductsWords';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { drawnWork, fitsScreen, LOOKS, shot, tappable, textSize } from './drawn-works';
import { finishedVisit, openVisit, serveVisit, visitPath } from './drawn-visit';
import { visitCheckout } from './visit-checkout';

const preview = useAuditPreview();
const words = finishWords.pl;
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const product = (id: string, name: string) => ({
  id,
  name,
  active: true,
  priceGrosze: 4900,
  stockQuantity: null,
});

for (const look of LOOKS)
  test.describe(`N10 after the payment ${look.name}`, () => {
    test.use({ viewport: { width: look.width, height: 844 }, isMobile: true, locale: 'pl-PL' });

    test('photos, the note and the products may be added, or skipped until the evening', async ({
      page,
    }) => {
      await page.addInitScript((theme) => {
        localStorage.setItem('beauty.business.theme', theme);
        localStorage.setItem('beauty.business.theme.user', theme);
      }, look.theme);
      await installAuditSession(page, 'owner');
      let visit = { ...finishedVisit, paidAt: null, paymentMethod: null } as typeof finishedVisit;
      await serveVisit(page, () => visit);
      await page.route('**' + auditBase + '/products', (route) =>
        route.fulfill({
          json: {
            products: [
              product('wax', 'Pasta matowa'),
              product('shampoo', 'Szampon nawilżający'),
              product('spray', 'Spray z solą morską'),
            ],
            reserved: [],
          },
        }),
      );
      await page.route(visitPath + '/last-visit', (route) =>
        route.fulfill({
          json: {
            lastVisit: {
              start: '2026-12-08T10:00:00Z',
              date: '2026-12-08',
              service: { id: 'cut', name: 'Combo' },
              staff: { id: 'staff', displayName: 'Ola' },
              note: 'Boki dziewięć, góra sześć centymetrów.',
              usedProducts: [{ id: 'wax', name: 'Pasta matowa' }],
              rhythmDays: null,
              wishes: null,
            },
          },
        }),
      );
      await page.route(visitPath + '/payment', (route) => {
        visit = {
          ...visit,
          version: 3,
          paidAt: '2027-01-12T12:00:00Z',
          paymentMethod: 'cash',
        };
        return route.fulfill({ json: visit });
      });
      const photos: ResultPhotoList['items'] = [];
      await page.route(visitPath + '/result-photos*', (route) => {
        if (route.request().method() === 'GET') return route.fulfill({ json: { items: photos } });
        const query = new URL(route.request().url()).searchParams;
        expect(query.get('consent')).toBe('true');
        photos.push({
          id: `p${photos.length + 1}`,
          label: query.get('label') as 'before' | 'after',
          url: `/v1/public/result-photos/p${photos.length + 1}?exp=1&sig=1`,
          contentType: 'image/webp',
          sizeBytes: 1,
          createdAt: '2027-01-12T12:00:00Z',
        });
        return route.fulfill({ status: 201, json: photos.at(-1) });
      });
      await page.route('**/v1/public/result-photos/*', (route) =>
        route.fulfill({
          contentType: 'image/svg+xml',
          body: drawnWork(/p2/.test(route.request().url()) ? 4 : 3),
        }),
      );
      let used: string[] = [];
      await page.route(visitPath + '/used-products/*', (route) => {
        const id = route.request().url().split('/').at(-1)!;
        used = route.request().postDataJSON().used ? [...used, id] : used.filter((p) => p !== id);
        return route.fulfill({ json: { sales: [], totalGrosze: 0, usedProductIds: used } });
      });
      const notes: unknown[] = [];
      await page.route(visitPath + '/note', (route) => {
        const body = route.request().postDataJSON();
        notes.push(body);
        visit = { ...visit, version: 4, note: body.note };
        return route.fulfill({ json: visit });
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });

      await openVisit(page, preview());
      const checkout = visitCheckout(page);
      await textSize(page, look, checkout.open);
      // As many presses as before: open, choose how, pay.
      await checkout.open.click();
      await checkout.method('cash').click();
      await checkout.pay.click();
      await expect(page.getByRole('heading', { name: words.title })).toBeVisible();
      await expect(page.getByText(words.later, { exact: true })).toBeVisible();
      await fitsScreen(page);
      await shot(page, 'n10-finish', look);
      await button(words.skip).click();
      await expect(page.getByRole('heading', { name: words.title })).toHaveCount(0);
      expect([notes, used, photos]).toEqual([[], [], []]);

      // Still today: from the card of the visit.
      await button(words.open).click();
      await tappable(button(words.skip), button(words.finish), button(words.asLast));
      await page.getByRole('switch', { name: words.consent }).click();
      for (const kind of ['before', 'after'] as const) {
        await button(words[kind]).click();
        const chooser = page.waitForEvent('filechooser');
        await button(invibWords.pl.gallery).click();
        await (await chooser).setFiles({ name: 'p.png', mimeType: 'image/png', buffer: PNG });
        await expect(page.getByRole('img', { name: new RegExp('^' + words[kind]) })).toBeVisible();
      }
      await button(words.asLast).click();
      await expect(page.getByLabel(pl.visit.note, { exact: true })).toHaveValue(
        'Boki dziewięć, góra sześć centymetrów.',
      );
      await fitsScreen(page);
      await page.getByRole('heading', { name: words.title }).scrollIntoViewIfNeeded();
      await shot(page, 'n10-finish-photos', look);
      const other = button(`${usedProductsWords.pl.title}: ${words.other}`);
      await other.scrollIntoViewIfNeeded();
      await shot(page, 'n10-finish-used', look);
      await other.click();
      await page.getByText('Szampon nawilżający', { exact: true }).last().click();
      await page
        .getByRole('button', { name: new RegExp('^' + usedProductsWords.pl.done.split(' ')[0]) })
        .click();
      await expect(button('Szampon nawilżający')).toBeVisible();
      await button(words.finish).click();
      await expect(page.getByRole('heading', { name: words.title })).toHaveCount(0);
      expect(used.sort()).toEqual(['shampoo', 'wax']);
      expect(notes).toEqual([{ version: 3, note: 'Boki dziewięć, góra sześć centymetrów.' }]);
      await expect(page.getByText('Boki dziewięć, góra sześć centymetrów.').last()).toBeVisible();
    });
  });
