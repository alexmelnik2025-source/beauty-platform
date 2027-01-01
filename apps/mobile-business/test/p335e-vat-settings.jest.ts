import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { ApiError, type BusinessApi, type VatSettings } from '../src/api';
import { pl } from '../src/locales/pl';
import { VatSettingsScreen } from '../src/screens/VatSettingsScreen';
import { dayNetWords } from '../src/screens/dayNetWords';
import { inventoryCache } from '../src/screens/ProductSalesSection';

type Control = {
  nativeID?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  accessibilityHint?: string;
  children?: ReactNode;
  accessibilityLabel?: string;
  role?: string;
  value?: string;
  editable?: boolean;
  style?: { flexWrap?: string; maxWidth?: string };
  accessibilityState?: { checked?: boolean; disabled?: boolean };
  onPress?: () => Promise<void>;
  onChangeText?: (text: string) => void;
};
const mounted = new Set<Control>();
function useMounted(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
}
function MockView(props: Control) {
  useMounted(props);
  return props.children;
}
function MockText(props: Control) {
  useMounted(props);
  return null;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: {
    OS: 'android',
    select: (options: { android?: unknown; default?: unknown }) =>
      options.android ?? options.default,
  },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  View: MockView,
  Pressable: MockView,
  Text: MockText,
  TextInput: MockText,
  ActivityIndicator: () => null,
}));
jest.mock('../src/FormScrollView', () => ({
  ...jest.requireActual<object>('../src/FormScrollView'),
  FormScrollView: MockView,
}));
jest.mock('../src/screens/HistoryScreen', () => ({ withNetworkTimeout: (p: unknown) => p }));
jest.mock('../src/screens/ProductSalesSection', () => ({ inventoryCache: { clear: jest.fn() } }));
jest.mock('../src/screens/DayNetSummary', () => ({ Rows: MockView }));
const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      HTMLIFrameElement: class {},
      innerWidth: 320,
      innerHeight: 640,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function control(label: string) {
  const matches = [...mounted].filter((p) => p.accessibilityLabel === label);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
const settings: VatSettings = {
  configured: true,
  vatPayer: true,
  serviceVatPercent: 8,
  productVatPercent: 23,
  serviceCommissionBase: 'net',
  productCommissionBase: 'gross',
  firstDay: false,
};
const w = dayNetWords.pl;
const services = w.servicesRate + ' %';
const products = w.productsRate + ' %';
const save = pl.salon.save;
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner',
  orgName: 'Org',
  locationName: 'Salon',
  city: '',
  currency: 'PLN',
} as const;

async function open(reply: unknown = settings) {
  jest.clearAllMocks();
  const authed = jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValueOnce(reply);
  await act(async () =>
    root.render(
      createElement(VatSettingsScreen, {
        api: { authed } as unknown as BusinessApi,
        t: pl,
        locale: 'pl',
        salon,
        backLabel: 'Back',
        onBack: jest.fn(),
      }),
    ),
  );
  return authed;
}
function typeRate(label: string, text: string) {
  act(() => control(label).onChangeText!(text));
}
async function press(label: string) {
  await act(async () => {
    await control(label).onPress!();
  });
}
function fieldError(label: string, key: string) {
  expect(control(label)).toMatchObject({
    'aria-invalid': true,
    'aria-describedby': key,
    accessibilityHint: w.invalid,
  });
  expect([...mounted].find((p) => p.nativeID === key)).toMatchObject({
    role: 'alert',
    children: expect.arrayContaining([w.invalid]),
  });
}

it.each([null, { ...settings, serviceVatPercent: null }, { ...settings, productVatPercent: 2.55 }])(
  'retries an unusable VAT response %#',
  async (reply) => {
    const api = await open(reply);
    expect([...mounted].some((p) => p.onChangeText)).toBe(false);
    api.mockResolvedValueOnce(settings);
    await press(pl.retry);
    expect(control(services).value).toBe('8');
    expect(control(products).value).toBe('23');
  },
);

it.each(['', '-1', '1,25', '100.1'])(
  'links the error to the invalid rate %j and accepts corrections',
  async (value) => {
    const api = await open();
    typeRate(services, value);
    await press(save);
    fieldError(services, 'serviceVatPercent');
    expect(control(products)['aria-invalid']).toBe(false);
    expect(api).toHaveBeenCalledTimes(1);
    typeRate(services, '0');
    expect(control(services)['aria-invalid']).toBe(false);
    typeRate(products, '100');
    api.mockResolvedValueOnce({ ...settings, serviceVatPercent: 0, productVatPercent: 100 });
    await press(save);
    expect(api).toHaveBeenLastCalledWith('PUT', expect.stringContaining('/reports/vat-settings'), {
      vatPayer: true,
      serviceVatPercent: 0,
      productVatPercent: 100,
    });
    expect([...mounted].some((p) => p.children === pl.salon.saved)).toBe(true);
  },
);

it('marks a rate rejected by the server, then clears its error on correction', async () => {
  const api = await open();
  typeRate(products, '7,5');
  api.mockRejectedValueOnce(
    new ApiError(400, 'invalid', 'VALIDATION_ERROR', [
      { path: 'productVatPercent', message: 'invalid' },
    ]),
  );
  await press(save);
  fieldError(products, 'productVatPercent');
  expect(control(services)['aria-invalid']).toBe(false);
  expect(control(products).value).toBe('7,5');
  typeRate(services, '9');
  fieldError(products, 'productVatPercent');
  typeRate(services, '8');
  typeRate(products, '7.6');
  expect(control(products)['aria-invalid']).toBe(false);
  api.mockResolvedValueOnce({ ...settings, productVatPercent: 7.6 });
  await press(save);
  expect(inventoryCache.clear).toHaveBeenCalledWith(salon);
});

it('sends one PUT for two taps and retries the same draft after a network failure', async () => {
  const api = await open();
  typeRate(services, '8,5');
  let fail!: (e: Error) => void;
  api.mockReturnValueOnce(
    new Promise((_, reject) => {
      fail = reject;
    }),
  );
  const submit = control(save).onPress!;
  await act(async () => {
    void submit();
    void submit();
  });
  expect(api).toHaveBeenCalledTimes(2);
  expect(control(products).editable).toBe(false);
  await act(async () => fail(new Error('offline')));
  expect([...mounted].some((p) => p.children === pl.error.network)).toBe(true);
  expect(control(services).value).toBe('8,5');
  expect(inventoryCache.clear).not.toHaveBeenCalled();
  api.mockResolvedValueOnce({ ...settings, serviceVatPercent: 8.5 });
  await press(save);
  expect(api.mock.calls[2]).toEqual(api.mock.calls[1]);
  expect(inventoryCache.clear).toHaveBeenCalledTimes(1);
});

it('ignores a late GET after leaving and reopening the screen', async () => {
  let finish!: (value: VatSettings) => void;
  await open(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  act(() => root.render(null));
  await open();
  const readRate = jest.fn(() => 45);
  await act(async () =>
    finish({
      ...settings,
      get serviceVatPercent() {
        return readRate();
      },
    }),
  );
  expect(readRate).not.toHaveBeenCalled();
  expect(control(services).value).toBe('8');
});

it('allows wrapping and bounds the VAT choices at 320px and 200% text', async () => {
  await open();
  expect(control(w.pays).style?.maxWidth).toBe('100%');
  expect(control(w.pays + ', ' + w.yes).accessibilityState?.checked).toBe(true);
  typeRate(services, '9');
  // Only the save button waits at the bottom (owner 01.01.2027).
  expect(control(pl.salon.save)).toBeDefined();
  expect([...mounted].some((p) => p.accessibilityLabel === pl.settings.dontSave)).toBe(false);
});
