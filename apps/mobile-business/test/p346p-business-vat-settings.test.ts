import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { TextInputProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, type BusinessApi, type VatSettings } from '../src/api';
import { pl } from '../src/locales/pl';
import { dayNetWords } from '../src/screens/dayNetWords';
import { VatSettingsScreen } from '../src/screens/VatSettingsScreen';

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
vi.mock('../src/FormScrollView', () => ({ FormScrollView: passthrough, FormGroup: passthrough }));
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
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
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

it('flags only the cleared product rate and accepts zero after correction', async () => {
  const request = await mount();
  typeRate(product, '');
  await save();
  expect(request).toHaveBeenCalledTimes(1);
  expect(inputs.get(product)).toMatchObject({
    'aria-invalid': true,
    'aria-describedby': 'productVatPercent',
    accessibilityHint: w.invalid,
  });
  expect(messages.get('productVatPercent')).toContain(w.invalid);
  expect(inputs.get(service)).toMatchObject({ 'aria-invalid': false });
  typeRate(product, '0');
  expect(messages.has('productVatPercent')).toBe(false);
  request.mockResolvedValueOnce({ ...settings, productVatPercent: 0 });
  await save();
  expect(request).toHaveBeenLastCalledWith('PUT', path, {
    vatPayer: true,
    serviceVatPercent: 8,
    productVatPercent: 0,
  });
  expect(messages.get('status')).toBe(pl.salon.saved);
});

it('keeps comma input after a network failure and retries the same numeric rates', async () => {
  const request = await mount();
  request
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ...settings, serviceVatPercent: 8.5 });
  typeRate(service, '8,5');
  await save();
  const body = { vatPayer: true, serviceVatPercent: 8.5, productVatPercent: 23 };
  expect(request).toHaveBeenNthCalledWith(2, 'PUT', path, body);
  expect(messages.get('error')).toBe(pl.error.network);
  expect(inputs.get(service)?.value).toBe('8,5');
  expect(clear).not.toHaveBeenCalled();
  await save();
  expect(request).toHaveBeenNthCalledWith(3, 'PUT', path, body);
  expect(clear).toHaveBeenCalledWith(salon);
  expect(messages.has('error')).toBe(false);
  expect(messages.get('status')).toBe(pl.salon.saved);
  expect(buttons.has(pl.salon.save)).toBe(false);
});

it('keeps the form hidden until the server permits reading settings', async () => {
  const request = await mount(
    vi.fn().mockRejectedValueOnce(new ApiError(403, 'Forbidden')).mockResolvedValueOnce(settings),
  );
  expect(messages.get('error')).toBe(pl.error.generic);
  expect(inputs.size).toBe(0);
  expect(buttons.has(pl.salon.save)).toBe(false);
  await act(async () => buttons.get(pl.retry)!());
  expect(request).toHaveBeenLastCalledWith('GET', path);
  expect(inputs.get(service)?.value).toBe('8');
  expect(messages.has('error')).toBe(false);
});

it('allows discarding the draft when write permission is revoked', async () => {
  const request = await mount();
  request.mockRejectedValueOnce(new ApiError(403, 'Forbidden'));
  typeRate(product, '12,5');
  await save();
  expect(messages.get('error')).toBe(pl.error.generic);
  expect(messages.has('status')).toBe(false);
  expect(clear).not.toHaveBeenCalled();
  expect(inputs.get(product)?.value).toBe('12,5');
  act(() => buttons.get('Back')!());
  act(() => buttons.get(pl.settings.dontSave)!());
  expect(inputs.get(product)?.value).toBe('23');
  expect(messages.has('error')).toBe(false);
  expect(request).toHaveBeenCalledTimes(2);
});
