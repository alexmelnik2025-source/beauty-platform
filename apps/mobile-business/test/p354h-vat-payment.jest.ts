import { createDraftStore, FormDrafts } from '../src/formDrafts';
import { PaymentMethodPicker } from '../src/screens/PaymentMethodPicker';
import { PaymentNote } from '../src/screens/PaymentNote';
import { PAYMENT_METHODS, type PaymentMethod } from '../src/payment';
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, useLayoutEffect, type ReactNode } from 'react';
import { type BusinessApi, type VatSettings } from '../src/api';
import { pl } from '../src/locales/pl';
import { VatSettingsScreen } from '../src/screens/VatSettingsScreen';
import { dayNetWords } from '../src/screens/dayNetWords';

type Control = {
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  value?: string;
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
  serviceVatPercent: 0,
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

async function press(label: string) {
  await act(async () => {
    await control(label).onPress!();
  });
}
function type(label: string, value: string) {
  act(() => control(label).onChangeText!(value));
}
const visible = (label: string) => [...mounted].some((p) => p.accessibilityLabel === label);

it.each([true, false])(
  'reconciles first-time VAT entries after a lost reply (server saved: %s)',
  async (confirmed) => {
    const empty: VatSettings = {
      ...settings,
      configured: false,
      vatPayer: null,
      serviceVatPercent: null,
      productVatPercent: null,
      firstDay: true,
    };
    const store = createDraftStore();
    const authed = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValueOnce(empty)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(confirmed ? settings : empty)
      .mockResolvedValueOnce(settings);
    const api = { authed } as unknown as BusinessApi;
    const open = async () =>
      act(async () =>
        root.render(
          createElement(FormDrafts, {
            store,
            children: createElement(VatSettingsScreen, {
              api,
              t: pl,
              locale: 'pl',
              salon,
              backLabel: 'Back',
              onBack: jest.fn(),
            }),
          }),
        ),
      );
    await open();
    expect(visible(services)).toBe(false);
    await press(w.pays + ', ' + w.yes);
    await press(save);
    for (const [label, key] of [
      [services, 'serviceVatPercent'],
      [products, 'productVatPercent'],
    ] as const) {
      expect(control(label)).toMatchObject({
        value: '',
        'aria-invalid': true,
        'aria-describedby': key,
      });
    }
    expect(authed).toHaveBeenCalledTimes(1);
    type(services, '0');
    expect(control(services)['aria-invalid']).toBe(false);
    expect(control(products)['aria-invalid']).toBe(true);
    type(products, '23');
    await press(save);
    expect(authed).toHaveBeenLastCalledWith(
      'PUT',
      expect.stringContaining('/reports/vat-settings'),
      {
        vatPayer: true,
        serviceVatPercent: 0,
        productVatPercent: 23,
      },
    );
    expect([...mounted].some((p) => p.children === pl.error.network)).toBe(true);
    act(() => root.render(null));
    await open();
    expect(control(services).value).toBe('0');
    expect(control(products).value).toBe('23');
    expect(visible(save)).toBe(!confirmed);
    expect(authed).toHaveBeenCalledTimes(3);
    if (!confirmed) {
      await press(save);
      expect(authed.mock.calls[3]).toEqual(authed.mock.calls[1]);
      expect(visible(save)).toBe(false);
    }
    expect(store.get('vat.' + salon.locationId)).toBeUndefined();
  },
);

it('keeps an unknown method unset while retrying note removal and confirming a replacement', async () => {
  const about = '10:30 Anna';
  const edit = pl.checkout.noteEdit + ': ' + about;
  const change = jest.fn();
  const remove = jest
    .fn<(note: string | null) => Promise<void>>()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(undefined);
  const unknown = 'future-method' as PaymentMethod;
  async function render(value: PaymentMethod, note: string) {
    await act(async () =>
      root.render(
        createElement(
          Fragment,
          null,
          createElement(PaymentMethodPicker, { t: pl, value, onChange: change }),
          createElement(PaymentNote, { t: pl, about, note, save: remove }),
        ),
      ),
    );
  }
  await render(unknown, 'Receipt');
  expect(control(pl.visit.paymentMethod).accessibilityRole).toBe('radiogroup');
  for (const method of PAYMENT_METHODS) {
    expect(control(pl.visit.paymentMethods[method])).toMatchObject({
      accessibilityRole: 'radio',
      accessibilityState: { checked: false },
    });
  }
  await press(edit);
  type(pl.checkout.note, '   ');
  await press(pl.checkout.noteSave);
  expect(control(pl.checkout.note).value).toBe('   ');
  expect([...mounted].some((p) => p.children === pl.error.network)).toBe(true);
  expect(change).not.toHaveBeenCalled();
  await press(pl.visit.paymentMethods.card);
  expect(control(pl.visit.paymentMethods.card).accessibilityState?.checked).toBe(true);
  expect(visible(pl.day.tillSave)).toBe(true);
  await press(pl.checkout.noteSave);
  expect(remove.mock.calls).toEqual([[null], [null]]);
  await render(unknown, '');
  expect(visible(pl.checkout.noteAdd + ': ' + about)).toBe(true);
  expect(visible(edit)).toBe(false);
  await press(pl.day.tillSave);
  expect(change.mock.calls).toEqual([['card'], ['card']]);
  await render('card', '');
  expect(visible(pl.day.tillSave)).toBe(false);
  expect(control(pl.visit.paymentMethods.card).accessibilityState?.checked).toBe(true);
});
