import { Children, act, createElement, isValidElement, useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, type BusinessApi, type ProductFormBody } from '../src/api';
import { pl } from '../src/locales/pl';
import { ProductForm } from '../src/screens/ProductForm';
import { purchaseLabel } from '../src/screens/ProductPurchase';
import { margin, productFields, serialize } from '../src/screens/productFormModel';
import { formWords } from '../src/screens/productFormWords';

const words = formWords.pl;
const draft = { ...productFields(), name: 'Wax', price: '12.31', cost: '1,23', costHasVat: true };
it.each([null, undefined, 0, -10, 23.45, 101, NaN, Infinity])(
  'does not deduct a hidden VAT rate of %s on a restored form',
  (vat) => {
    expect(purchaseLabel('pl', vat, true)).toBe(words.cost);
    expect(serialize(draft, 'draft', vat).purchasePriceGrosze).toBe(123);
    expect(margin(draft.price, draft.cost, vat, true)).toEqual({ value: 1108, percent: 90 });
  },
);

it.each([
  ['0,03', 2],
  ['0.01', 1],
  ['0', 0],
  [' ', null],
] as const)('rounds VAT on %s once, including half a grosz', (cost, net) => {
  const saved = serialize({ ...draft, cost }, 'draft', 20);
  expect(saved.purchasePriceGrosze).toBe(net);
  expect(serialize(productFields(saved), 'draft', 20)).toEqual(saved);
});

type Control = {
  children?: ReactNode;
  disabled?: boolean;
  onPress: () => void;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityState?: { checked?: boolean };
};
let button: Control;
let toggle: Control;
function capture(props: Control) {
  if (
    isValidElement<{ children: ReactNode }>(props.children) &&
    props.children.props.children === words.save
  )
    button = props;
  if (props.accessibilityLabel === words.costHasVat) toggle = props;
  return null;
}
vi.mock('react-native', async () => {
  const group = ({ children }: { children: ReactNode }) => children;
  return {
    ...(await vi.importActual<object>('react-native-web')),
    View: group,
    ScrollView: group,
    KeyboardAvoidingView: group,
    Text: () => null,
    TextInput: () => null,
    PixelRatio: { getFontScale: () => 2 },
    useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  };
});
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: (props: Control) => capture(props),
  Button: () => null,
  ErrorText: () => null,
}));
vi.mock('../src/formFields', () => ({ FieldError: () => null }));
let stock: string;
vi.mock('../src/formDrafts', () => ({
  useFormDraft(key: string, initial: unknown) {
    return [
      ...useState(
        key === 'products.form' ? { ...draft, stock } : key === 'products.second' ? true : initial,
      ),
      vi.fn(),
    ];
  },
}));
type Root = { render(node: ReactNode): void; unmount(): void };
let root: Root | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.unstubAllGlobals();
});

async function mount(quantity: string) {
  stock = quantity;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  const { createRoot } = await vi.importActual<{ createRoot(container: object): Root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  const save = vi.fn<(body: ProductFormBody) => Promise<void>>();
  const pending = Promise.withResolvers<unknown>();
  const settings = vi.fn((_signal: AbortSignal) => pending.promise);
  const api = { productForm: () => ({ save, settings }) } as unknown as BusinessApi;
  const onSaved = vi.fn();
  await act(async () =>
    root!.render(
      createElement(ProductForm, {
        api,
        t: pl,
        locale: 'pl',
        vat: 23,
        onCancel: vi.fn(),
        onSaved,
        salon: {
          orgId: 'o',
          orgName: 'Org',
          locationId: 'l',
          locationName: 'Salon',
          city: '',
          role: 'owner',
          currency: 'PLN',
        },
      }),
    ),
  );
  return { save, onSaved, settings, pending };
}

it('lets the VAT switch label wrap at 320 px and double text size', async () => {
  await mount('0');
  const label = Children.toArray(toggle.children)[0];
  if (
    !isValidElement<{
      children: ReactNode;
      style: unknown;
      numberOfLines?: number;
      allowFontScaling?: boolean;
    }>(label)
  )
    throw new Error('Missing VAT label');
  expect(label.props.children).toBe(words.costHasVat);
  expect(label.props.style).toContainEqual(expect.objectContaining({ flex: 1, minWidth: 0 }));
  expect(label.props.numberOfLines).toBeUndefined();
  expect(label.props.allowFontScaling).not.toBe(false);
});

it.each(['1.5', '0,5'])(
  'blocks a fractional count of %s even on a repeated press',
  async (quantity) => {
    const { save } = await mount(quantity);
    expect(button.disabled).toBe(true);
    await act(async () => {
      button.onPress();
      button.onPress();
    });
    expect(save).not.toHaveBeenCalled();
  },
);
it.each(['', '0'])(
  'submits one purchase per attempt with stock "%s" and allows retry after rejection',
  async (quantity) => {
    const { save, onSaved } = await mount(quantity);
    expect(toggle).toMatchObject({
      accessibilityRole: 'switch',
      accessibilityState: { checked: true },
    });
    expect(button.disabled).toBe(false);
    save.mockRejectedValueOnce(new ApiError(400, 'Invalid')).mockResolvedValueOnce(undefined);
    for (const attempt of [1, 2]) {
      await act(async () => {
        button.onPress();
        button.onPress();
      });
      expect(save).toHaveBeenCalledTimes(attempt);
      expect(save).toHaveBeenLastCalledWith(
        expect.objectContaining({ stockQuantity: 0, priceGrosze: 1231, purchasePriceGrosze: 100 }),
      );
      expect(onSaved).toHaveBeenCalledTimes(attempt - 1);
    }
  },
);
it('cancels the settings read before a late incomplete response', async () => {
  const { settings, pending, save } = await mount('0');
  const signal = settings.mock.calls[0]![0];
  expect(signal.aborted).toBe(false);
  await act(async () => root!.unmount());
  root = undefined;
  expect(signal.aborted).toBe(true);
  pending.resolve({});
  await pending.promise;
  expect(save).not.toHaveBeenCalled();
});
