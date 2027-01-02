import { createElement, useEffect, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ClientApi, ClientAppointment, VisitCoupons } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { VisitPayment } from '../src/screens/VisitPayment';
import { VisitScreen } from '../src/screens/VisitScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/WishPhotosPicker', () => ({ VisitPhotos: () => null }));
vi.mock('../src/screens/VisitPayment', () => ({ VisitPayment: vi.fn(() => null) }));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState), useEffect: vi.fn(react.useEffect) };
});

it('ignores a late coupon list after leaving and sends a double tap only once', async () => {
  const visit = {
    id: 'v',
    status: 'confirmed',
    canChange: true,
    start: '2099-01-01T10:00:00Z',
    end: '2099-01-01T11:00:00Z',
    date: '2099-01-01',
    time: '10:00',
    timezone: 'UTC',
    currency: 'PLN',
    discountGrosze: 0,
    service: { name: 'Cut', priceGrosze: 101 },
    staff: { displayName: 'A' },
    salon: { name: 'S', addressLine: '', city: '', postalCode: '' },
    wishes: {},
    wishQuestions: {},
    coupons: [],
  } as unknown as ClientAppointment;
  const list = Promise.withResolvers<VisitCoupons>();
  const api = { visitCoupons: vi.fn(() => list.promise), useCoupon: vi.fn(async () => visit) };
  const onChanged = vi.fn();
  const setCoupons = vi.fn();
  const react = await vi.importActual<typeof import('react')>('react');
  vi.mocked(useState)
    // The first state says whether the visit could not be opened without internet.
    .mockImplementationOnce((initial?: unknown) => react.useState(initial))
    .mockImplementationOnce(() => [visit, vi.fn()])
    .mockImplementation((initial?: unknown) => {
      if (initial && typeof initial === 'object' && 'ready' in initial)
        return [initial, setCoupons];
      return react.useState(initial);
    });
  renderToStaticMarkup(
    createElement(VisitScreen, {
      api: api as unknown as ClientApi,
      visit,
      t: DICTIONARIES.pl,
      locale: 'pl',
      onChanged,
      onBack: vi.fn(),
      onBook: vi.fn(),
      onSessionEnded: vi.fn(),
    }),
  );
  const load = vi
    .mocked(useEffect)
    .mock.calls.find(
      ([, deps]) => deps?.[0] === api && deps[1] === visit.id && deps[2] === true,
    )![0];
  const leave = load();
  expect(api.visitCoupons).toHaveBeenCalledExactlyOnceWith('v');
  const { onCoupon } = vi.mocked(VisitPayment).mock.lastCall![0];
  onCoupon('a', true);
  onCoupon('a', true);
  expect(api.useCoupon).toHaveBeenCalledExactlyOnceWith('v', 'a');
  await vi.waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  if (typeof leave === 'function') leave();
  setCoupons.mockClear();
  list.resolve({ available: [], applied: [], tier: null });
  await list.promise;
  await Promise.resolve();
  expect(setCoupons).not.toHaveBeenCalled();
});
