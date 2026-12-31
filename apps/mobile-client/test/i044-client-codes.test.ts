import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { carrierName } from '../src/screens/ShippingOrders';
import { wishesSummary } from '../src/wishes';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/storage', () => ({ tokenStore: {} }));

const schemas = JSON.parse(
  readFileSync(new URL('../../../packages/api-client/openapi.json', import.meta.url), 'utf8'),
).components.schemas;
const visit = schemas.ClientAppointment.properties;
const wishes = visit.wishes.properties;
const loyalty = schemas.ClientLoyalty.properties.items.items.properties;
const staff = schemas.PublicLocation.properties.staff.items.properties;

it.each(LOCALES)('has readable labels for client API choices in %s', (locale) => {
  const t = DICTIONARIES[locale];
  function check(codes: string[], labels: Record<string, string>) {
    for (const code of codes) {
      expect(labels[code], code).toMatch(/\S/);
      expect(labels[code], code).not.toMatch(/_|^[A-Z_]{4,}$/);
    }
  }
  check(visit.status.enum, t.visits.status);
  check(wishes.drink.enum, t.wishStep.drink);
  check(wishes.mood.enum, t.wishStep.mood);
  check(wishes.mood.enum, t.wishStep.bookingMood);
  check(staff.languages.items.enum, t.spoken);
  check(staff.specialties.items.enum, t.specialty);
  check(loyalty.history.items.properties.type.enum, t.bonuses.type);
  check(loyalty.coupons.items.properties.status.enum, t.bonuses.coupon);
  check(schemas.PublicShopProduct.properties.category.enum, t.shop.categories);
  check(schemas.ShippingOrder.properties.status.enum, t.shipping);
  expect(
    wishesSummary(
      {
        wishes: { drink: 'water', mood: null, note: null },
        wishQuestions: { drinks: ['water'], mood: false, note: false },
      },
      t,
    ),
  ).toBe(t.wishStep.drink.water);
});

it.each(LOCALES)('distinguishes carrier codes from names in %s', (locale) => {
  const t = DICTIONARIES[locale];
  expect(carrierName('regional_courier', t)).toBe(t.shipping.other);
  expect(carrierName('other', t)).toBe(t.shipping.other);
  expect(carrierName('poczta_polska', t)).toBe('Poczta Polska');
  expect(carrierName('inpost', t)).toBe('InPost');
  expect(carrierName('dpd', t)).toBe('DPD');
  expect(carrierName('dhl', t)).toBe('DHL');
});
