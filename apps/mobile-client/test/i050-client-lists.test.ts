import { expect, it, vi } from 'vitest';
import { mapHeight, mapLayout, MARKER_SIZE } from '../src/map';
import { matchingPlaces } from '../src/screens/home/homePlaces';
import { marketPrice } from '../src/shop';

const salons = Array.from({ length: 50 }, (_, i) => ({
  city: 'Warszawa',
  addressLine: `Prosta ${i + 1}, Wola`,
  latitude: 52.23,
  longitude: 21.01,
}));

it('checks the repeated home suggestion only once per directory page', () => {
  const normalize = vi.spyOn(String.prototype, 'normalize');
  try {
    const matches = matchingPlaces(salons, 'wola');
    const checks = normalize.mock.contexts.filter(
      (value) => String(value) === 'warszawa, wola',
    ).length;
    expect(matches).toEqual(['Warszawa, Wola']);
    expect(checks).toBeLessThanOrEqual(1);
  } finally {
    normalize.mockRestore();
  }
});

it('keeps dense pins tappable without comparing each grid candidate to every pin', () => {
  const abs = vi.spyOn(Math, 'abs');
  try {
    const { markers } = mapLayout(salons, 320, mapHeight(320, salons.length))!;
    const comparisons = abs.mock.calls.length;
    expect(markers.map((m) => m.item)).toEqual(salons);
    for (const [i, pin] of markers.entries()) {
      for (const other of markers.slice(0, i)) {
        expect(
          Math.max(Math.abs(pin.x - other.x), Math.abs(pin.y - other.y)),
        ).toBeGreaterThanOrEqual(MARKER_SIZE);
      }
    }
    expect(comparisons).toBeLessThan(4 * salons.length ** 2);
  } finally {
    abs.mockRestore();
  }
});

it('reuses number formats across 300 products and switches locale and precision', () => {
  const formats = vi.spyOn(Intl, 'NumberFormat');
  try {
    const prices = Array.from({ length: 300 }, (_, i) => marketPrice(1000 + i, 'PLN', 'pl'));
    expect(prices[0]).toBe('10 zł');
    expect(prices[299]).toBe('12,99 zł');
    expect(formats.mock.calls.length).toBeLessThanOrEqual(2);
    expect(marketPrice(1299, 'EUR', 'en')).toBe('12.99 €');
    expect(
      marketPrice(1299, 'EUR', 'en', {
        currency: 'EUR',
        currencyPrecision: 3,
        defaultLanguage: 'en',
      }),
    ).toBe('1.299 €');
  } finally {
    formats.mockRestore();
  }
});
