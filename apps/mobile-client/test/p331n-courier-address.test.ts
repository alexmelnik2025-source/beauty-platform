import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ClientApi } from '../src/api';
import { readAddress } from '../src/screens/market/addressRead';
import { CourierField } from '../src/screens/market/CourierField';

vi.mock('react-native', () => vi.importActual('react-native-web'));

it.each([
  ['  al. T. Kościuszki 12A/3 ', ' Łódź ', 'al. T. Kościuszki 12A/3, Łódź'],
  ['\u00a0', 'Bielsko-Biała', 'Bielsko-Biała'],
  ['ul. 3 Maja 7', '  ', 'ul. 3 Maja 7'],
  [null, undefined, ''],
  [' ', '\n', ''],
  [{}, 'Gdańsk', 'Gdańsk'],
])('reads street %j and city %j without empty parts', async (addressLine, city, expected) => {
  const api = { salon: async () => ({ addressLine, city }) } as unknown as ClientApi;
  const show = vi.fn();
  const close = readAddress(api, 'pl', 'park', show);
  await new Promise((resolve) => setTimeout(resolve, 0));
  close();
  expect(show).toHaveBeenCalledWith(expected);
});

it('links the courier error to the postal code and clears it after correction', () => {
  const render = (value: string, error?: string) =>
    renderToStaticMarkup(
      createElement(CourierField, {
        label: 'Kod pocztowy',
        hint: 'Kod',
        inputRef: vi.fn(),
        value,
        error,
      }),
    );
  const invalid = render('90001', 'Wpisz kod w formacie 00-000');
  expect(invalid).toContain('aria-label="Kod pocztowy"');
  expect(invalid).toContain('aria-invalid="true"');
  const id = invalid.match(/aria-describedby="([^"]+)"/)?.[1];
  expect(id).toBeTruthy();
  expect(invalid).toContain('id="' + id + '"');
  expect(invalid).toContain('role="alert"');
  expect(invalid).toContain('! Wpisz kod w formacie 00-000');
  const valid = render('90-001');
  expect(valid).not.toContain('role="alert"');
  expect(valid).not.toContain('aria-describedby');
});
