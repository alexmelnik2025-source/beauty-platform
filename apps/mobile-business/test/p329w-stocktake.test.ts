import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Product, type Stocktake } from '../src/api';
import { createDraftStore, FormDrafts } from '../src/formDrafts';
import { pl as t } from '../src/locales/pl';
import { StocktakeCard } from '../src/screens/StocktakeCard';

type Control = {
  label?: string;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
  value?: string;
};
const controls = new Set<Control>();
function control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function container({ children }: { children: ReactNode }) {
  return children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  View: container,
  Text: control,
  TextInput: control,
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('../src/FormScrollView', () => ({
  FormCard: container,
  FormGroup: container,
  FormButton: control,
}));
vi.mock('../src/ui', () => ({ colors: {}, Button: control, ErrorText: control }));
vi.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: vi.fn() }));

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(async () => {
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { createRoot } = await vi.importActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const salon = {
  orgId: 'org',
  locationId: 'loc',
  orgName: 'Org',
  locationName: 'Salon',
  city: '',
  role: 'owner' as const,
  currency: 'PLN',
};
const products = ['wax', 'oil'].map((id) => ({ id, name: id, stockQuantity: 3 }) as Product);
const receipt = {
  products: products.map((p, index) => ({ ...p, stockQuantity: index ? 5 : 2 })),
  changed: 2,
  missingPieces: 1,
  extraPieces: 2,
};

async function editCounts() {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const store = createDraftStore();
  const read = vi
    .spyOn(api, 'products')
    .mockResolvedValue({ products, reserved: [], sold30Days: [] });
  const write = vi.spyOn(api, 'stocktake').mockResolvedValue(receipt);
  const onSaved = vi.fn();
  await act(async () =>
    root.render(
      createElement(FormDrafts, {
        store,
        children: createElement(StocktakeCard, {
          salon,
          t,
          api,
          products,
          onRefresh: vi.fn(),
          onSaved,
        }),
      }),
    ),
  );
  const inputs = () => [...controls].filter((c) => c.onChangeText);
  await act(async () => {
    const [wax, oil] = inputs();
    wax!.onChangeText!('2');
    oil!.onChangeText!('5');
  });
  const press = () => [...controls].find((c) => c.label === t.products.stocktakeSave)!.onPress!();
  return { read, write, onSaved, inputs, press, store };
}

it('runs one stock check and one write across repeated presses', async () => {
  const { read, write, onSaved, press } = await editCounts();
  let resolveWrite!: (result: Stocktake) => void;
  write.mockReturnValueOnce(
    new Promise((resolve) => {
      resolveWrite = resolve;
    }),
  );
  await act(async () => {
    press();
    press();
  });
  expect(write).toHaveBeenCalledTimes(1);
  await act(async () => press());
  expect(read).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledTimes(1);
  expect(onSaved).not.toHaveBeenCalled();
  await act(async () => resolveWrite(receipt));
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledWith(receipt);
});

it.each([
  { changed: 1 },
  { missingPieces: 0 },
  { extraPieces: 0 },
  { products: products.slice(1) },
])('keeps both counts and reuses the request after a partial receipt %j', async (partial) => {
  const { write, onSaved, press, inputs, store } = await editCounts();
  write.mockResolvedValueOnce({ ...receipt, ...partial });
  await act(async () => press());
  expect(onSaved).not.toHaveBeenCalled();
  expect(inputs().map((c) => c.value)).toEqual(['2', '5']);
  const key = write.mock.calls[0]![3];
  expect(store.get('stocktake.org.loc.unconfirmed')?.value).toMatchObject({ key });
  await act(async () => press());
  expect(write).toHaveBeenCalledTimes(2);
  expect(write.mock.calls[1]).toEqual(write.mock.calls[0]);
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledWith(receipt);
});
