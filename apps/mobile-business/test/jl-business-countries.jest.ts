import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { BusinessApi, type Locale, type LocationCountry } from '../src/api';
import { useSalonCountries } from '../src/useSalonCountries';
import { prague, warsaw } from './salonCountries';

const api = new BusinessApi('', { get: async () => null, set: async () => {} });
let root: { render(node: ReactNode): void; unmount(): void };
let state: ReturnType<typeof useSalonCountries>;
let requests: { resolve(rows: LocationCountry[]): void; reject(error: Error): void }[];

function Probe({ locale, enabled }: { locale: Locale; enabled: boolean }) {
  state = useSalonCountries(api, locale, enabled);
  return null;
}

function render(locale: Locale = 'en', enabled = true) {
  return act(async () => root.render(createElement(Probe, { locale, enabled })));
}

beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
  requests = [];
  jest.spyOn(api, 'locationCountries').mockImplementation(
    () =>
      new Promise<LocationCountry[]>((resolve, reject) => {
        requests.push({ resolve, reject });
      }),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(Intl, 'DisplayNames');
  jest.restoreAllMocks();
});

it('loads only when enabled and relabels countries without fetching again', async () => {
  // phoneIntl removes DisplayNames to simulate Hermes.
  Object.defineProperty(Intl, 'DisplayNames', {
    configurable: true,
    value: class {
      constructor(private locales: string[]) {}
      of(code: string) {
        return this.locales[0] + '-' + code;
      }
    },
  });
  await render('en', false);
  expect(requests).toHaveLength(0);
  await render();
  expect(state).toMatchObject({ loading: true, failed: false, countries: [], options: [] });
  await act(async () => requests[0]!.resolve([prague, warsaw]));
  expect(state.countries).toEqual([prague, warsaw]);
  expect(state.loading).toBe(false);
  expect(state.options).toEqual([
    { value: 'PL', label: 'en-GB-PL' },
    { value: 'CZ', label: 'en-GB-CZ' },
  ]);
  await render('pl');
  expect(state.options[0]).toEqual({ value: 'PL', label: 'pl-PL-PL' });
  expect(requests).toHaveLength(1);
});

it('uses the supplied name when region localization fails', async () => {
  await render();
  await act(async () => requests[0]!.resolve([{ ...warsaw, country: 'XK', name: 'Kosovo' }]));
  expect(state.options).toEqual([{ value: 'XK', label: 'Kosovo' }]);
});

it('names the EU on a phone that cannot, Poland first and then in the order of the language', async () => {
  const eu = ['AT', 'CZ', 'HU', 'LT', 'LV', 'PL'];
  await render('pl');
  await act(async () =>
    requests[0]!.resolve(eu.map((country) => ({ ...warsaw, country, name: 'x' + country }))),
  );
  expect(state.options.map((o) => o.label)).toEqual([
    'Polska',
    'Austria',
    'Czechy',
    'Litwa',
    'Łotwa',
    'Węgry',
  ]);
  await render('ru');
  expect(state.options.map((o) => o.label)).toEqual([
    'Польша',
    'Австрия',
    'Венгрия',
    'Латвия',
    'Литва',
    'Чехия',
  ]);
});

it('clears a load error on retry and accepts an empty list', async () => {
  await render();
  await act(async () => requests[0]!.reject(new Error('offline')));
  expect(state).toMatchObject({ failed: true, loading: false, countries: [], options: [] });
  await act(async () => state.reload());
  expect(state).toMatchObject({ failed: false, loading: true });
  await act(async () => requests[1]!.resolve([]));
  expect(state).toMatchObject({ failed: false, loading: false, countries: [], options: [] });
});

it('ignores a stale response after reloading', async () => {
  await render();
  await act(async () => state.reload());
  await act(async () => requests[1]!.resolve([warsaw]));
  await act(async () => requests[0]!.resolve([prague]));
  expect(state.countries).toEqual([warsaw]);
});
