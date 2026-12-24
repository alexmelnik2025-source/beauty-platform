import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { expect, test } from '@playwright/test';
import {
  auditBase,
  expectAuditTextFits,
  installAuditSession,
  useAuditPreview,
} from './audit-business';

const preview = useAuditPreview();
for (const width of [320, 390]) {
  test.describe(`Polish visit picker at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, locale: 'pl-PL' });
    test('searches and saves several used products, then removes one', async ({ page }) => {
      const date = '2026-12-08';
      await page.clock.setFixedTime(new Date(date + 'T09:00:00Z'));
      await installAuditSession(page, 'owner');
      const visit = {
        id: 'og',
        date,
        time: '12:00',
        start: date + 'T11:00:00Z',
        end: date + 'T11:30:00Z',
        status: 'confirmed',
        service: { id: 'cut', name: 'Strzyżenie' },
        staff: { id: 'staff', displayName: 'Anna' },
        customer: { id: 'ewa', name: 'Ewa' },
        priceGrosze: 8000,
        paidAt: null,
        version: 1,
        durationMinutes: 30,
        note: 'Wrażliwa skóra',
      };
      const path = auditBase + '/appointments/og';
      const first = {
        id: 'cream',
        name: 'Krem',
        barcode: null,
        catalogProductId: 'card',
        active: true,
        priceGrosze: 1400,
        stockQuantity: 8,
      };
      const items = [
        first,
        { ...first, id: 'wax', name: 'Wosk', barcode: '222333', catalogProductId: null },
      ];
      const used = new Set<string>();
      const writes: string[] = [];
      const sales = () => ({ sales: [], totalGrosze: 0, usedProductIds: [...used] });
      await page.route('**' + auditBase + '/**', (route) => {
        const url = new URL(route.request().url()).pathname;
        if (url.startsWith(path + '/used-products/') && route.request().method() === 'PUT') {
          const id = url.split('/').pop()!;
          const { used: add } = route.request().postDataJSON();
          writes.push((add ? '+' : '-') + id);
          if (add) used.add(id);
          else used.delete(id);
          return route.fulfill({ json: sales() });
        }
        const replies: Record<string, unknown> = {
          [auditBase + '/calendar']: {
            from: date,
            location: { timezone: 'Europe/Warsaw', currency: 'PLN' },
            staff: [],
            appointments: [visit],
          },
          [auditBase + '/waitlist']: { items: [] },
          [path]: visit,
          [path + '/photos']: { items: [] },
          [path + '/coupons']: { tier: null, applied: [], available: [] },
          [path + '/reservations']: { reservations: [], toHandGrosze: 0 },
          [path + '/products']: sales(),
          [auditBase + '/products']: { products: items, sold30Days: [] },
          [auditBase + '/shop/catalog/card']: {
            id: 'card',
            brand: 'Reuzel',
            ean: '987654321',
            photoId: null,
          },
        };
        return url in replies ? route.fulfill({ json: replies[url] }) : route.fallback();
      });
      await page.goto(preview());
      const coupons = page.waitForResponse('**' + path + '/coupons');
      await page.getByRole('button', { name: /Ewa · Strzyżenie/ }).click();
      await (await coupons).finished();
      await expect(page.getByText('Aktywne kupony (0)')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Klient jest', exact: true })).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Nie przyszedł', exact: true })).toBeDisabled();
      await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
      const section = page.getByTestId('visit-used-products');
      await expect(section.getByRole('heading', { name: 'Użyte produkty' })).toBeVisible();
      await expect(
        section.getByText(
          'Po wizycie klient dowie się, czego użyto podczas usługi, a aplikacja zaproponuje mu zakup u Was.',
        ),
      ).toBeVisible();
      await expect(section.locator('../preceding-sibling::*[1]')).toContainText('Strzyżenie');
      await section.getByRole('button', { name: '+ Zaznacz produkty' }).click();
      const search = page.getByRole('textbox', { name: 'Szukaj lub wpisz kod kreskowy' });
      const cream = page.getByRole('checkbox', { name: 'Krem' });
      await search.fill('987654');
      await expect(cream).toBeVisible();
      await search.fill('rEuZel');
      await cream.click();
      await expect(cream).toBeChecked();
      await search.fill('wos');
      await expect(cream).toHaveCount(0);
      await page.getByRole('checkbox', { name: 'Wosk' }).click();
      const submit = page.getByRole('button', { name: 'Gotowe · 2' });
      await expectAuditTextFits(submit);
      const catalogue = '**' + auditBase + '/products';
      let release!: () => void;
      const delayed = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(
        catalogue,
        async (route) => {
          await delayed;
          await route.fallback();
        },
        { times: 1 },
      );
      const refresh = page.waitForRequest(catalogue);
      await submit.click();
      await refresh;
      await expect(search).toHaveCount(0);
      await expect(section.getByText('1 szt.', { exact: true })).toHaveCount(2);
      await expect(section.getByRole('button', { name: '+ Dodaj kolejne' })).toBeVisible();
      const remove = section.getByRole('button', { name: 'Usuń z listy — Krem' });
      await expect(remove).toHaveText('×');
      release();
      await expect(remove).toBeEnabled();
      await page.route(
        catalogue,
        (route) => route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } }),
        { times: 1 },
      );
      await remove.click();
      const t = DICTIONARIES.pl;
      await expect(section.getByText(t.error.generic)).toBeVisible();
      await section.getByRole('button', { name: new RegExp(t.retry) }).click();
      await expect(section.getByText(t.error.generic)).toHaveCount(0);
      await expect(section.getByText('Krem', { exact: true })).toHaveCount(0);
      await expect(section.getByText('Wosk', { exact: true })).toBeVisible();
      expect(writes).toEqual(['+cream', '+wax', '-cream']);
    });
  });
}
