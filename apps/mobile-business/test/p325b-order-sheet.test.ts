import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi, Locale, ShippingOrder } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { ShippingOrderRow } from '../src/screens/ShippingOrderRow';
import type { SalonChoice } from '../src/screens/SalonsScreen';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const product = 'Balsam'.repeat(60);
function render(locale: Locale, patch: Record<string, unknown> = {}) {
  const order = {
    id: 'order',
    name: 'Anna',
    items: [{ name: product, quantity: 22 }],
    totalGrosze: 2500,
    currency: 'PLN',
    status: 'delivered',
    ...patch,
  } as ShippingOrder;
  return renderToStaticMarkup(
    createElement(ShippingOrderRow, {
      api: {} as BusinessApi,
      salon: {} as SalonChoice,
      t: DICTIONARIES[locale],
      locale,
      order,
      largeText: true,
      disabled: false,
      onChanged: vi.fn(),
      onVerify: vi.fn(),
      onBusyChange: vi.fn(),
    }),
  );
}

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'keeps the full product and quantity together for screen readers (%s)',
  (locale) => {
    const o = DICTIONARIES[locale].businessMenu.orders;
    const html = render(locale);
    expect(html).toContain('>' + product + '<');
    expect(html).toContain('aria-label="' + product + ' · ' + fill(o.quantity, { n: '22' }) + '"');
    expect(html).toContain('aria-label="' + o.client + ' · Anna"');
  },
);

it('shows only usable address parts in delivery order', () => {
  const html = render('pl', {
    street: '  ',
    postalCode: ' 00-001 ',
    city: ' Warszawa ',
    country: null,
  });
  expect(html).toContain('>00-001 Warszawa<');
  expect(html).toContain('aria-label="' + DICTIONARIES.pl.shipping.title + ' · 00-001 Warszawa"');
});

it('ignores malformed address parts and an empty recipient', () => {
  const html = render('en', { name: '  ', street: {}, city: 'London' });
  expect(html).toContain('>London<');
  expect(html).toContain('aria-label="Shipping"');
});

it('reads the tracking number without a dangling separator when the carrier is missing', () => {
  const html = render('en', { trackingNumber: ' 123 ', carrier: null });
  expect(html).toContain('>123<');
  expect(html).toContain('aria-label="Tracking number · 123"');
});

it('keeps the carrier and tracking number on separate lines at large font sizes', () => {
  const html = render('en', { trackingNumber: '123', carrier: 'dpd' });
  expect(html).toContain('>DPD\n123<');
  expect(html).toContain('aria-label="Carrier · DPD · Tracking number · 123"');
});
