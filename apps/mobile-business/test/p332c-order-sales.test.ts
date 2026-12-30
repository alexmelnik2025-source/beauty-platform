import { expect, it, vi } from 'vitest';
import { BusinessApi, type VisitProductSales, type VisitReservations } from '../src/api';
import { changeSaleStaff, reservationAction } from '../src/orderSales';
import type { SalonChoice } from '../src/screens/SalonsScreen';

const owner: SalonChoice = {
  orgId: 'org',
  orgName: 'Salon',
  locationId: 'loc',
  locationName: 'Main',
  city: 'Warsaw',
  currency: 'PLN',
  role: 'owner',
};
const visit = 'https://api.test/v1/organizations/org/locations/loc/appointments/visit';

function server(reply: unknown) {
  const request = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(reply));
  const api = new BusinessApi(
    'https://api.test',
    { get: async () => 'saved-refresh-token-0123456789', set: async () => {} },
    (url, init) =>
      url.endsWith('/v1/auth/refresh')
        ? Promise.resolve(
            Response.json({
              accessToken: 'access',
              refreshToken: 'next-refresh-token-0123456789',
              expiresIn: 900,
              user: {
                id: 'owner',
                email: 'owner@example.com',
                name: 'Owner',
                locale: 'pl',
                emailVerified: true,
              },
            }),
          )
        : request(url, init),
  );
  return { api, request };
}

it('returns an empty sales list when the last sale is gone', async () => {
  const { api } = server({ sales: [], totalGrosze: 0 });
  await expect(changeSaleStaff(api, owner, 'visit', 'sale', null)).resolves.toStrictEqual({
    sales: [],
    totalGrosze: 0,
  });
});

it('cancels without assigning a seller and preserves the remaining amount to hand over', async () => {
  const item = {
    productId: 'gel',
    name: 'Gel',
    quantity: 1,
    unitPriceGrosze: 99,
    totalGrosze: 99,
    photoId: null,
    createdAt: '2026-12-30T09:45:00Z',
    saleId: null,
    productActive: true,
  };
  const reply: VisitReservations = {
    reservations: [
      { ...item, id: 'first', status: 'cancelled' },
      { ...item, id: 'second', status: 'reserved' },
    ],
    toHandGrosze: 99,
  };
  const { api, request } = server(reply);
  await expect(
    reservationAction(api, owner, 'visit', 'first', 'cancel', 'staff'),
  ).resolves.toStrictEqual(reply);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith(
    visit + '/reservations/first/cancel',
    expect.objectContaining({ method: 'POST' }),
  );
  expect(request.mock.calls[0]?.[1]?.body).toBeUndefined();
});

it('passes incomplete rows through without inventing prices or dropping the handed item', async () => {
  const reply = {
    reservations: [
      { id: 'old', productId: null },
      { id: 'new', status: 'handed', saleId: 'sale', totalGrosze: 1 },
    ],
    toHandGrosze: 0,
  };
  const { api, request } = server(reply);
  await expect(
    reservationAction(api, owner, 'visit', 'new', 'hand-over', null),
  ).resolves.toStrictEqual(reply);
  expect(request).toHaveBeenCalledWith(
    visit + '/reservations/new/hand-over',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ saleStaffId: null }) }),
  );
});

it('keeps exact grosze across a whole-zloty boundary when changing the seller', async () => {
  const reply: VisitProductSales = {
    sales: [
      {
        id: 'sale',
        saleStaffId: 'staff',
        productId: 'gel',
        name: 'Gel',
        quantity: 3,
        unitPriceGrosze: 33,
        totalGrosze: 99,
      },
      {
        id: 'other',
        productId: null,
        name: 'Bag',
        quantity: 1,
        unitPriceGrosze: 2,
        totalGrosze: 2,
      },
    ],
    totalGrosze: 101,
  };
  const { api, request } = server(reply);
  await expect(changeSaleStaff(api, owner, 'visit', 'sale', 'staff')).resolves.toStrictEqual(reply);
  expect(request).toHaveBeenCalledWith(
    visit + '/products/sale',
    expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ saleStaffId: 'staff' }) }),
  );
});

it('keeps a late hand-over response separate from a duplicate request conflict', async () => {
  const { api, request } = server({ reservations: [], toHandGrosze: 0 });
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  request
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(
      Response.json(
        { error: { code: 'CONFLICT', message: 'Already handed over' } },
        { status: 409 },
      ),
    );
  const handOver = () => reservationAction(api, owner, 'visit', 'new', 'hand-over', 'staff');
  const first = handOver();
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  await expect(handOver()).rejects.toMatchObject({ status: 409 });
  const reply = {
    reservations: [{ id: 'new', status: 'handed', saleId: 'sale' }],
    toHandGrosze: 0,
  };
  finish(Response.json(reply));
  await expect(first).resolves.toStrictEqual(reply);
  expect(request).toHaveBeenCalledTimes(2);
});
