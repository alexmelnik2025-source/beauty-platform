import { describe, it, expect } from 'vitest';
import { ClientApi, type ShippingBody } from '../src/api';
import { deliveryFee, trackingLink } from '../src/shop';

describe('courier delivery', () => {
  it('waives the delivery fee at the threshold, including a zero threshold', () => {
    const offer = { priceGrosze: 4999, shippingPriceGrosze: 1500 };
    expect(deliveryFee({ ...offer, freeShippingFromGrosze: 5000 })).toBe(1500);
    expect(deliveryFee({ ...offer, priceGrosze: 5000, freeShippingFromGrosze: 5000 })).toBe(0);
    expect(deliveryFee({ ...offer, freeShippingFromGrosze: 0 })).toBe(0);
    expect(deliveryFee({ ...offer, freeShippingFromGrosze: null })).toBe(1500);
  });
  it('keeps the carrier host fixed and encodes the tracking number', () => {
    expect(trackingLink('dpd', 'a&b')).toBe('https://tracktrace.dpd.com.pl/parcelDetails?p1=a%26b');
    expect(trackingLink('other', '123')).toBeNull();
  });
  it('replays a guest order with the same idempotency key after a lost response', async () => {
    const requests: RequestInit[] = [];
    const api = new ClientApi(
      'https://shop.test',
      { get: async () => null, set: async () => {} },
      async (url, init) => {
        expect(url).toBe('https://shop.test/v1/public/locations/salon/shop/orders');
        requests.push(init!);
        if (requests.length === 1) throw new TypeError('Connection lost');
        return Response.json({ id: 'order' });
      },
    );
    const body: ShippingBody = {
      name: 'Anna',
      phone: '+48600100200',
      street: 'Polna 2',
      postalCode: '00-001',
      city: 'Warszawa',
      country: 'PL',
      locale: 'pl',
      expectedShippingGrosze: 0,
      items: [{ productId: 'product', quantity: 1, expectedPriceGrosze: 5500 }],
    };
    const send = () =>
      api.orderDelivery('salon', body, 'same-key', { email: 'anna@example.org', code: '000001' });
    await expect(send()).rejects.toThrow('Connection lost');
    await expect(send()).resolves.toEqual({ id: 'order' });
    expect(requests[0]).toEqual(requests[1]);
    expect(JSON.parse(String(requests[0]?.body))).toMatchObject(body);
    expect(requests[0]?.headers).toHaveProperty('idempotency-key', 'same-key');
  });
});
