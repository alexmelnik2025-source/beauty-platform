import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi, VisitProductSales } from '../src/api';
import { changeSaleStaff } from '../src/orderSales';
import { OrderCard } from '../src/screens/OrderCard';
import type { SalonChoice } from '../src/screens/SalonsScreen';

const dimensions = vi.hoisted(() => ({ width: 320, fontScale: 1 }));
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => dimensions,
}));
vi.mock('../src/screens/ShippingOrderRow', async () => ({
  OrdersBusy: (await import('react')).createContext(false),
}));
vi.mock('../src/screens/OrderSheet', () => ({ OrderPhoto: () => null }));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function card(overrides: Partial<Parameters<typeof OrderCard>[0]>) {
  return render(
    createElement(OrderCard, {
      api: {} as BusinessApi,
      client: 'Anna',
      product: 'Gel',
      detail: '0 zł',
      label: ' ·  · ',
      onPress: vi.fn(),
      ...overrides,
    }),
  );
}

it.each([undefined, 'Done'])(
  'keeps the amount readable with incomplete order data (%s)',
  (finished) => {
    const html = card({ finished, product: undefined, action: 'Open' });
    expect(html).toContain('>0 zł<');
    expect(html).toContain(`aria-label="${finished ?? 'Open'} · Anna · 0 zł"`);
  },
);

it.each([undefined, 'Done'])(
  'ignores malformed text fields without losing valid details (%s)',
  (finished) => {
    const html = card({
      finished,
      client: null as unknown as string,
      product: {} as string,
      label: 'Order #123 ·  · 0 zł',
    });
    expect(html).toContain('aria-label="Order #123 · 0 zł"');
    expect(html).toContain('>0 zł<');
  },
);

it.each([1, 2])('keeps long names and the refund at 320px with font scale %s', (scale) => {
  dimensions.fontScale = scale;
  const product = 'Odżywka'.repeat(40);
  const client = 'Олександра'.repeat(15);
  const detail = '−21 474 836,48 zł';
  const label = ['Open', client, product, detail].join(' · ');
  const html = card({ client, product, detail, label, action: 'Open' });
  for (const value of [product, client, detail]) expect(html).toContain('>' + value + '<');
  expect(html).toContain(`aria-label="${label}"`);
  if (scale === 2) expect(html).toContain('flex-basis:100%');
});

const salon = { orgId: 'org', locationId: 'loc', role: 'owner' } as SalonChoice;
it.each([0, 4_294_967_299, -12345])(
  'preserves %s grosze when changing staff after a lost response',
  async (totalGrosze) => {
    const response: VisitProductSales = {
      sales: [
        {
          id: 'sale',
          name: 'Gel',
          productId: null,
          quantity: 1,
          unitPriceGrosze: totalGrosze,
          totalGrosze,
          saleStaffId: null,
        },
      ],
      totalGrosze,
    };
    const error = new Error('offline');
    const authed = vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce(response);
    const api = { authed } as unknown as BusinessApi;
    const update = () => changeSaleStaff(api, salon, 'visit', 'sale', null);
    await expect(update()).rejects.toBe(error);
    expect(authed).toHaveBeenCalledTimes(1);
    const result = await update();
    expect(result.totalGrosze).toBe(totalGrosze);
    expect(result.sales[0]?.totalGrosze).toBe(totalGrosze);
    expect(authed).toHaveBeenCalledTimes(2);
    expect(authed).toHaveBeenLastCalledWith(
      'PATCH',
      '/v1/organizations/org/locations/loc/appointments/visit/products/sale',
      { saleStaffId: null },
    );
  },
);
