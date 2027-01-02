import { expect, it, jest } from '@jest/globals';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { OrderTicket } from '../src/screens/MarketOrders';
import { isActive, orderCode, statusText, orderWords } from '../src/screens/orderWords';
import type { Ticket } from '../src/screens/pickupOrder';
jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('expo-secure-store', () => ({}));

const order: Ticket = {
  id: 'd50a9402-9921-4741-8154-d8a683fed40a',
  locationId: 'a',
  createdAt: '2027-01-02T10:00:00Z',
  name: 'Private name',
  email: 'private@example.org',
  phone: null,
  street: null,
  postalCode: null,
  city: null,
  country: 'PL',
  currency: 'EUR',
  paymentMethod: 'at_salon',
  status: 'accepted',
  pickupAt: '2027-01-12T09:15:00Z',
  pickupTimezone: 'Europe/Warsaw',
  salonName: 'ABC',
  salonSlug: 'abc',
  salonAddress: 'Polna 2',
  shippingGrosze: 0,
  totalGrosze: 4900,
  carrier: null,
  trackingNumber: null,
  items: [{ productId: 'mask', name: 'Mask', quantity: 2, unitPriceGrosze: 2450 }],
};
it.each(LOCALES)(
  'keeps pickup and courier statuses distinct and the QR free of personal data in %s',
  (locale) => {
    const t = DICTIONARIES[locale];
    expect(orderCode(order.id)).toBe('D50A9402');
    expect(statusText(order, locale, t)).toBe(orderWords[locale].ready);
    const render = (o: Ticket) =>
      renderToStaticMarkup(
        createElement(OrderTicket, { order: o, t, locale, signedIn: true, onChange: () => {} }),
      );
    const html = render(order);
    expect(html).toContain('D50A 9402');
    expect(html).toContain(orderWords[locale].payment);
    expect(html).toMatch(/10[:.]15/);
    expect(html).toContain('Polna 2');
    expect(html).not.toContain('private@example.org');
    expect(html).not.toContain(order.id);
    const courier = { ...order, pickupAt: undefined, street: 'Street 4' };
    expect(statusText(courier, locale, t)).toBe(t.shipping.accepted);
    expect(render(courier)).toContain('Street 4');
    expect(render(courier)).not.toContain('D50A');
    for (const status of ['delivered', 'cancelled'] as const) {
      const closed = { ...order, status };
      expect(isActive(closed)).toBe(false);
      expect(render(closed)).not.toContain('D50A');
      expect(render(closed)).not.toContain(orderWords[locale].payment);
      expect(render(closed)).not.toContain(orderWords[locale].change);
    }
  },
);
