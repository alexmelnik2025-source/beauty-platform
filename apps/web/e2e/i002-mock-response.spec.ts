import { expect, test } from '@playwright/test';
import { checkedJson } from './mock-response';
import { salonVisit } from './visit-fixture';

test('names a missing required field even when the field is nullable', () => {
  const photos = { items: [], deleteAfter: null };
  expect(checkedJson('VisitPhotoList', photos)).toEqual(photos);
  expect(() => checkedJson('VisitPhotoList', { items: [] })).toThrow(/VisitPhotoList\.deleteAfter/);
});

test('reports the index of the item whose field would be lost in JSON', () => {
  const sale = {
    id: 'one',
    productId: null,
    name: 'Test',
    quantity: 1,
    unitPriceGrosze: 2500,
    totalGrosze: 2500,
  };
  const sales = [sale, { ...sale, id: 'two', productId: undefined }];
  expect(() =>
    checkedJson('VisitProductSales', { usedProductIds: [], sales, totalGrosze: 5000 }),
  ).toThrow(/VisitProductSales\.sales\[1\]\.productId/);
});

test('rejects a wrong type instead of skipping the nested checks', () => {
  expect(() => checkedJson('VisitPhotoList', { items: {}, deleteAfter: null })).toThrow(
    /VisitPhotoList\.items.*array/,
  );
});

test('checks a nullable customer only when present and names the missing nested field', () => {
  const visit = salonVisit('2026-12-15');
  const walkIn = { ...visit, customer: null };
  const incomplete = { ...visit, customer: { ...visit.customer, birthdayToday: undefined } };
  expect(() => checkedJson('AppointmentList', [walkIn, incomplete])).toThrow(
    /^Invalid mock response: AppointmentList\[1\]\.customer\.birthdayToday: missing required field$/,
  );
});
