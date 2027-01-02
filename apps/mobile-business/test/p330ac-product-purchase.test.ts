import { createElement, type ReactNode, type ComponentProps } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi, Product } from '../src/api';
import { pl } from '../src/locales/pl';
import { ProductListSection } from '../src/screens/ProductListSection';
import { pickupQuantity } from '../src/screens/pickupQuantity';
import { PurchaseVat, purchaseLabel } from '../src/screens/ProductPurchase';
import { formWords } from '../src/screens/productFormWords';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
const drafts = new Map<string, string>([['products.deliveryId', 'wax']]);
vi.mock('../src/formDrafts', () => ({
  useFormDraft: (key: string, initial: unknown) => [drafts.get(key) ?? initial, vi.fn()],
}));
vi.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: vi.fn() }));
const submit =
  vi.fn<(props: ComponentProps<typeof import('../src/FormScrollView').FormButton>) => void>();
vi.mock('../src/FormScrollView', async (original) => {
  const actual = await original<typeof import('../src/FormScrollView')>();
  return {
    ...actual,
    FormButton: (props: ComponentProps<typeof actual.FormButton>) => {
      if (props.label === pl.products.restockAdd) submit(props);
      return createElement(actual.FormButton, props);
    },
  };
});
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function receive(quantity: string) {
  drafts.set('products.delivery', quantity);
  submit.mockClear();
  const product: Product = {
    id: 'wax',
    name: 'Wax',
    active: true,
    priceGrosze: 2500,
    stockQuantity: 5,
    lowStockAt: null,
    effectiveLowStockAt: null,
    lowStock: false,
    purchasePriceGrosze: null,
    supplier: null,
    barcode: null,
    inSalonShop: true,
    inMarketplace: false,
    catalogProductId: null,
  };
  const restockProduct = vi.fn().mockResolvedValue(undefined);
  const onReload = vi.fn().mockResolvedValue(undefined);
  const html = render(
    createElement(ProductListSection, {
      api: { restockProduct } as unknown as BusinessApi,
      t: pl,
      locale: 'pl',
      salon: {
        orgId: 'org',
        locationId: 'loc',
        city: '',
        orgName: 'Org',
        locationName: 'Salon',
        currency: 'PLN',
        role: 'owner',
      },
      inventory: { products: [product], sold30Days: [], reserved: [] },
      loadFailed: false,
      onReload,
      onProductsChanged: vi.fn(),
      header: createElement('div'),
      expandedId: product.id,
      onSelect: vi.fn(),
    }),
  );
  const label = pl.products.restockFor.replace('{name}', product.name);
  const field = html.match(/<input\b[^>]*>/g)?.find((tag) => tag.includes(`aria-label="${label}"`));
  expect(field).toBeDefined();
  return { html, field, button: submit.mock.lastCall![0], restockProduct, onReload };
}

it.each(['', '  ', '0', '1.5', '1,5', '-1', '100001'])(
  'blocks receipt of "%s" and links errors to the quantity input',
  (quantity) => {
    const { html, field, button } = receive(quantity);
    expect(button.disabled).toBe(true);
    if (!quantity.trim()) {
      expect(html).not.toContain(pl.products.deliveryInvalid);
      expect(field).not.toContain('aria-invalid="true"');
      return;
    }
    expect(field).toContain('aria-invalid="true"');
    const id = field?.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(id).toBeTruthy();
    const alert = html
      .match(/<[^>]+role="alert"[^>]*>[^<]+/g)
      ?.find((tag) => tag.includes(`id="${id}"`));
    expect(alert).toContain('! ' + pl.products.deliveryInvalid);
  },
);

it('submits a whole quantity only once on a double press', async () => {
  const { field, button, restockProduct, onReload } = receive('2');
  expect(field).not.toContain('aria-invalid="true"');
  expect(button.disabled).toBe(false);
  const receipt = Promise.withResolvers<void>();
  restockProduct.mockReturnValueOnce(receipt.promise);
  button.onPress();
  await Promise.resolve();
  button.onPress();
  expect(onReload).not.toHaveBeenCalled();
  receipt.resolve();
  expect(restockProduct).toHaveBeenCalledExactlyOnceWith(
    'org',
    'loc',
    'wax',
    2,
    expect.stringMatching(/^stock-[a-z0-9-]+$/),
  );
  await vi.waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
});

it('counts whole positive reservations without rounding or coercing incomplete data', () => {
  expect(pickupQuantity(undefined)).toBe(0);
  expect(pickupQuantity([])).toBe(0);
  const reserved = JSON.parse(
    '[null,{},{"quantity":""},{"quantity":0},{"quantity":1.5},{"quantity":"2"},{"quantity":9007199254740992}]',
  );
  expect(pickupQuantity(reserved)).toBe(0);
  expect(pickupQuantity([...reserved, { productId: 'wax', quantity: 2 }])).toBe(2);
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'distinguishes a zero or decimal purchase price from missing input (%s)',
  (locale) => {
    const money = vi.fn(String);
    const preview = (cost: string, hasVat = true) =>
      render(
        createElement(PurchaseVat, { cost, locale, vat: 23, hasVat, money, onChange: vi.fn() }),
      );
    for (const cost of ['', '  ', '1,234', '-1'])
      expect(preview(cost)).not.toContain('purchase-net');
    expect(preview('12.30', false)).not.toContain('purchase-net');
    expect(money).not.toHaveBeenCalled();
    expect(purchaseLabel(locale, 23, false)).toBe(formWords[locale].costNet);
    expect(preview('0')).toContain('>0<');
    const html = preview('12,30');
    expect(html).toContain('>1000<');
    expect(html).toContain(`aria-label="${formWords[locale].costHasVat}"`);
    expect(html).toContain('aria-checked="true"');
  },
);
