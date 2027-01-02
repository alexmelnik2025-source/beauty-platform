import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { ApiError, type BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { SalesTaxScreen } from '../src/screens/SalesTaxScreen';
import { salesTaxWords } from '../src/screens/salesTaxWords';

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
  label?: string;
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
jest.mock('../src/screens/DayNetSummary', () => ({ Rows: MockView, MoneyRow: MockText }));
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
const t = DICTIONARIES.en;
const w = salesTaxWords.en;
const services = w.services + ' %';
const products = w.products + ' %';
const path = '/v1/organizations/org/locations/loc/reports/sales-tax-settings';

async function open() {
  const authed = jest
    .fn<(...args: unknown[]) => Promise<unknown>>()
    .mockResolvedValueOnce({ servicePercent: 0, productPercent: 8.25, configured: true });
  await act(async () =>
    root.render(
      createElement(SalesTaxScreen, {
        api: { authed } as unknown as BusinessApi,
        t,
        locale: 'en',
        salon: {
          orgId: 'org',
          locationId: 'loc',
          role: 'owner',
          orgName: 'Org',
          locationName: 'Salon',
          city: '',
          currency: 'USD',
          country: 'US',
        },
        backLabel: 'Back',
        onBack: jest.fn(),
      }),
    ),
  );
  return authed;
}
const example = () =>
  [...mounted]
    .filter((p) => p.label && typeof p.value === 'string')
    .map((p) => p.label + ' ' + p.value);
const type = (label: string, text: string) => act(() => control(label).onChangeText!(text));
const save = () => act(async () => void (await control(t.salon.save).onPress!()));

it('shows both percents and what a client pays for a product of $24', async () => {
  await open();
  expect([control(services).value, control(products).value]).toEqual(['0', '8.25']);
  expect(example()).toEqual(['Product $24.00', 'Tax 8.25% $1.98', 'Client pays $25.98']);
  expect([...mounted].some((p) => p.accessibilityLabel === t.salon.save)).toBe(false);
});

it('saves both percents; an empty box is no tax', async () => {
  const authed = await open();
  type(services, '8,875');
  type(products, '');
  expect(example()).toEqual(['Product $24.00', 'Tax 0% $0.00', 'Client pays $24.00']);
  const body = { servicePercent: 8.875, productPercent: 0 };
  authed.mockResolvedValueOnce({ ...body, configured: true });
  await save();
  expect(authed.mock.calls.at(-1)).toEqual(['PUT', path, body]);
  expect(control(services).value).toBe('8.875');
});

it('does not send a percent over 20 and says what is wrong under it', async () => {
  const authed = await open();
  type(products, '82.5');
  await save();
  expect(authed).toHaveBeenCalledTimes(1);
  expect(control(products)).toMatchObject({ 'aria-invalid': true, accessibilityHint: w.invalid });
  expect(control(services)['aria-invalid']).toBe(false);
});

it('keeps what was typed when saving fails', async () => {
  const authed = await open();
  type(products, '9');
  authed.mockRejectedValueOnce(new ApiError(403, 'no'));
  await save();
  expect(control(products).value).toBe('9');
  expect(control(t.salon.save)).toBeDefined();
});
