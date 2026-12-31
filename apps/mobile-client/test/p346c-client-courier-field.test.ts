import { createElement as h, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { CourierField, FieldPair } from '../src/screens/market/CourierField';

const dimensions = vi.hoisted(() => ({ width: 320, fontScale: 1 }));
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => dimensions,
}));

const longCity = 'Bielsko-Biała '.repeat(60).trim();
const cityLabel = 'Miejscowość dostawy';
const postalLabel = 'Kod pocztowy';

function renderPair(fontScale: number, city: string, error?: string) {
  dimensions.fontScale = fontScale;
  const children: ComponentProps<typeof FieldPair>['children'] = [
    h(CourierField, {
      key: 'postal',
      label: postalLabel,
      hint: 'Kod',
      value: '00-001',
      inputRef: vi.fn(),
    }),
    h(CourierField, {
      key: 'city',
      label: cityLabel,
      hint: 'Miasto',
      value: city,
      error,
      inputRef: vi.fn(),
    }),
  ];
  return renderToStaticMarkup(h(FieldPair, { children }));
}

it.each([
  [1, '', 'Podaj miasto'],
  [2, longCity, 'Nazwa miasta jest za długa'],
] as const)(
  'keeps the city error separate from the postal code at 320px and scale %i',
  (scale, value, error) => {
    const html = renderPair(scale, value, error);
    const inputs = html.match(/<input\b[^>]*>/g) ?? [];
    expect(inputs).toHaveLength(2);
    const [postal = '', city = ''] = inputs;
    expect(postal).toContain(`aria-label="${postalLabel}"`);
    expect(postal).not.toContain('aria-describedby');
    expect(postal).not.toContain('aria-invalid="true"');
    expect(city).toContain(`aria-label="${cityLabel}"`);
    expect(city).toContain(`value="${value}"`);
    expect(city).toContain('aria-invalid="true"');
    const id = city.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(id).toBeTruthy();
    expect(html.slice(html.indexOf(city))).toContain(`id="${id}"`);
    expect(html.match(/role="alert"/g)).toHaveLength(1);
    expect(html).toContain(`! ${error}`);
  },
);

it('uses short hints in a row at 320px and moves full labels above the inputs at 200%', () => {
  const compact = renderPair(1, '');
  expect(compact).toContain('flex-direction:row');
  expect(compact).toContain('placeholder="Kod"');
  expect(compact).toContain('placeholder="Miasto"');

  const enlarged = renderPair(2, '');
  expect(enlarged).not.toContain('flex-direction:row');
  expect(enlarged).not.toContain('placeholder=');
  const [beforePostal, beforeCity] = enlarged.split('<input');
  expect(beforePostal).toContain(`>${postalLabel}<`);
  expect(beforeCity).toContain(`>${cityLabel}<`);
});
