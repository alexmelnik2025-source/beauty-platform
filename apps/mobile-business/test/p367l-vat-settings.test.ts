import {
  act,
  Children,
  isValidElement,
  createElement,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import { StyleSheet, type TextInputProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi, VatSettings } from '../src/api';
import { pl } from '../src/locales/pl';
import { dayNetWords } from '../src/screens/dayNetWords';
import { VatSettingsScreen } from '../src/screens/VatSettingsScreen';

const rows = new Map<string, { row: unknown; field: unknown }>();
type ElementProps = { children?: ReactNode; style?: unknown; accessibilityLabel?: string };
function RateGroup({ children }: ElementProps) {
  const [row] = Children.toArray(children);
  if (!isValidElement<ElementProps>(row)) throw new Error('Missing rate row');
  const [, field] = Children.toArray(row.props.children);
  if (!isValidElement<ElementProps>(field)) throw new Error('Missing rate field');
  const [input] = Children.toArray(field.props.children);
  if (!isValidElement<ElementProps>(input)) throw new Error('Missing rate input');
  useCapture(rows, input.props.accessibilityLabel!, {
    row: row.props.style,
    field: field.props.style,
  });
  return children;
}
const inputs = new Map<string, TextInputProps>();
const buttons = new Map<string, () => void>();
const messages = new Map<string, ReactNode>();
const clear = vi.fn();

function passthrough({ children }: { children: ReactNode }) {
  return children;
}
function useCapture<T>(map: Map<string, T>, key: string, value: T) {
  useLayoutEffect(() => {
    map.set(key, value);
    return () => {
      map.delete(key);
    };
  }, [map, key, value]);
  return null;
}

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  View: passthrough,
  Text: ({ role, children, nativeID }: { role?: string; children: ReactNode; nativeID?: string }) =>
    useCapture(messages, nativeID ?? role ?? 'text', children),
  ScrollView: passthrough,
  KeyboardAvoidingView: passthrough,
  Modal: passthrough,
  TextInput: (props: TextInputProps) => useCapture(inputs, props.accessibilityLabel!, props),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: ({
    accessibilityLabel,
    onPress,
    children,
  }: {
    accessibilityLabel?: string;
    onPress: () => void;
    children: ReactNode;
  }) => {
    useCapture(buttons, accessibilityLabel ?? '', onPress);
    return children;
  },
  Button: ({ label, onPress }: { label: string; onPress: () => void }) =>
    useCapture(buttons, label, onPress),
  ErrorText: ({ children }: { children: ReactNode }) => useCapture(messages, 'error', children),
}));
vi.mock('../src/FormScrollView', () => ({ FormScrollView: passthrough, FormGroup: RateGroup }));
vi.mock('../src/screens/DayNetSummary', () => ({ Rows: passthrough }));
vi.mock('../src/screens/HistoryScreen', () => ({ withNetworkTimeout: (p: unknown) => p }));
vi.mock('../src/screens/ProductSalesSection', () => ({
  inventoryCache: { clear: (...args: unknown[]) => clear(...args) },
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  clear.mockClear();
  vi.stubGlobal('window', { innerWidth: 320, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

const settings: VatSettings = {
  configured: true,
  vatPayer: true,
  firstDay: false,
  serviceVatPercent: 8,
  productVatPercent: 23,
  serviceCommissionBase: 'net',
  productCommissionBase: 'gross',
};
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner',
  orgName: 'Org',
  locationName: 'Salon',
  city: '',
  currency: 'PLN',
} as const;
const path = '/v1/organizations/org/locations/loc/reports/vat-settings';
const w = dayNetWords.pl;
const service = w.servicesRate + ' %';
const product = w.productsRate + ' %';

async function mount(authed = vi.fn().mockResolvedValueOnce(settings)) {
  await act(async () =>
    root.render(
      createElement(VatSettingsScreen, {
        api: { authed } as unknown as BusinessApi,
        salon,
        t: pl,
        locale: 'pl',
        backLabel: 'Back',
        onBack: vi.fn(),
      }),
    ),
  );
  return authed;
}
function typeRate(label: string, text: string) {
  act(() => inputs.get(label)!.onChangeText!(text));
}
const save = () => act(async () => buttons.get(pl.salon.save)!());

it.each([
  [0, 100],
  [100, 0],
  [0.1, 99.9],
])(
  'saves service %s and product %s together and treats equivalent edits as unchanged',
  async (serviceVatPercent, productVatPercent) => {
    const request = await mount();
    const rates = { serviceVatPercent, productVatPercent };
    request.mockResolvedValueOnce({ ...settings, ...rates });
    typeRate(service, String(serviceVatPercent).replace('.', ','));
    typeRate(product, String(productVatPercent).replace('.', ','));
    await save();
    expect(request).toHaveBeenLastCalledWith('PUT', path, { vatPayer: true, ...rates });
    expect(messages.get('status')).toBe(pl.salon.saved);
    expect(inputs.get(service)?.value).toBe(String(serviceVatPercent).replace('.', ','));
    expect(inputs.get(product)?.value).toBe(String(productVatPercent).replace('.', ','));
    typeRate(service, serviceVatPercent.toFixed(1));
    typeRate(product, productVatPercent.toFixed(1));
    expect(buttons.has(pl.salon.save)).toBe(false);
  },
);

it('does not silently turn an unknown product rate into zero on load or retry', async () => {
  const request = await mount(
    vi
      .fn()
      .mockResolvedValueOnce({ ...settings, productVatPercent: 'unknown' })
      .mockResolvedValueOnce({ ...settings, serviceVatPercent: 100, productVatPercent: 0 }),
  );
  expect(messages.get('error')).toBe(pl.error.generic);
  expect(inputs.size).toBe(0);
  expect(buttons.has(pl.salon.save)).toBe(false);
  await act(async () => buttons.get(pl.retry)!());
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
  expect(inputs.get(product)?.value).toBe('0');
  expect(inputs.get(service)?.value).toBe('100');
  expect(messages.has('error')).toBe(false);
});

it('keeps both edits after an unknown rate in the save reply and retries with the corrected limit', async () => {
  const request = await mount();
  request
    .mockResolvedValueOnce({ ...settings, serviceVatPercent: 0, productVatPercent: null })
    .mockResolvedValueOnce({ ...settings, serviceVatPercent: 0, productVatPercent: 99.9 });
  typeRate(service, '0');
  typeRate(product, '100');
  await save();
  expect(request).toHaveBeenNthCalledWith(2, 'PUT', path, {
    vatPayer: true,
    serviceVatPercent: 0,
    productVatPercent: 100,
  });
  expect(messages.get('error')).toBe(pl.error.generic);
  expect(messages.has('status')).toBe(false);
  expect(clear).not.toHaveBeenCalled();
  expect(inputs.get(service)?.value).toBe('0');
  expect(inputs.get(product)?.value).toBe('100');
  typeRate(product, '99,9');
  expect(messages.has('error')).toBe(false);
  await save();
  expect(request).toHaveBeenNthCalledWith(3, 'PUT', path, {
    vatPayer: true,
    serviceVatPercent: 0,
    productVatPercent: 99.9,
  });
  expect(clear).toHaveBeenCalledExactlyOnceWith(salon);
  expect(messages.get('status')).toBe(pl.salon.saved);
  expect(buttons.has(pl.salon.save)).toBe(false);
});

it('allows both rate rows to wrap and shrink at 320 px with errors on both limits', async () => {
  const request = await mount();
  typeRate(service, '-0,1');
  typeRate(product, '100,1');
  await save();
  expect(request).toHaveBeenCalledTimes(1);
  for (const label of [service, product]) {
    const { row, field } = rows.get(label)!;
    expect(row).toMatchObject({ flexWrap: 'wrap' });
    expect(StyleSheet.flatten(field as object)).toMatchObject({ maxWidth: '100%' });
    expect(StyleSheet.flatten(inputs.get(label)?.style)).toMatchObject({ flexShrink: 1 });
    expect(inputs.get(label)).toMatchObject({ 'aria-invalid': true, accessibilityHint: w.invalid });
  }
  expect(messages.get('serviceVatPercent')).toContain(w.invalid);
  expect(messages.get('productVatPercent')).toContain(w.invalid);
});
