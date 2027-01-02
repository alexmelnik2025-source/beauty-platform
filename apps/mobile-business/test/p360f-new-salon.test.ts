import { act, createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessApi, type LocationCountry } from '../src/api';
import { emptyNewSalon, newSalonBodies, withCountry } from '../src/newSalon';
import { setupFinished, setupState } from '../src/setup';
import { useSalonCountries } from '../src/useSalonCountries';
import { warsaw } from './salonCountries';

const market = {
  country: 'XX',
  name: 'Test Islands',
  timezone: 'Etc/UTC',
  currency: 'USD',
  postalCodePattern: '^IS-[0-9]{3}$',
};

it('keeps an unfamiliar market and the original company through successive blank field corrections', () => {
  const draft = withCountry(
    {
      ...emptyNewSalon(warsaw),
      orgName: ' Studio ',
      locationName: '\u00a0',
      addressLine: '\t',
      city: ' \u00a0 ',
      postalCode: ' ',
    },
    market,
  );
  expect(newSalonBodies(draft, 'en')).toEqual({ problem: 'address' });
  const addressed = { ...draft, addressLine: ' 1 Main Road ' };
  expect(newSalonBodies(addressed, 'en')).toEqual({ problem: 'city' });
  const located = { ...addressed, city: ' Port ' };
  expect(newSalonBodies(located, 'en')).toEqual({ problem: 'postalCode' });
  expect(newSalonBodies({ ...located, postalCode: ' IS-001 ' }, 'en')).toEqual({
    organization: { name: 'Studio', country: 'PL' },
    location: {
      name: 'Studio',
      addressLine: '1 Main Road',
      city: 'Port',
      postalCode: 'IS-001',
      country: 'XX',
      timezone: 'Etc/UTC',
      currency: 'USD',
      defaultLocale: 'en',
    },
  });
});

it('uses the refreshed legal status even when the visible policy fields suggest the opposite', () => {
  const ready = {
    services: [{ active: true, id: 'cut' }],
    staff: [{ active: true, id: 'a', serviceIds: ['cut'] }],
    hoursSet: true,
    location: {
      bookingTerms: 'Terms',
      privacyPolicy: 'Privacy',
      onlineBookingEnabled: true,
      legalReady: false,
    },
  } as Parameters<typeof setupState>[0];
  const blocked = setupState(ready);
  expect(blocked.filter((row) => !row.done)).toEqual([{ step: 'legal', done: false }]);
  expect(setupFinished(blocked)).toBe(false);
  const refreshed = setupState({
    ...ready,
    location: { ...ready.location, bookingTerms: ' ', privacyPolicy: '', legalReady: true },
  });
  expect(setupFinished(refreshed)).toBe(true);
});

it('ignores a late failure after a double retry restores the country list', async () => {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  let failOldRequest!: (error: Error) => void;
  const pending = new Promise<LocationCountry[]>((_, reject) => {
    failOldRequest = reject;
  });
  const load = vi
    .spyOn(api, 'locationCountries')
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce([warsaw, { ...market, name: ' \u00a0 ' }])
    .mockResolvedValueOnce([market])
    .mockResolvedValue([]);
  let state!: ReturnType<typeof useSalonCountries>;
  function Probe() {
    state = useSalonCountries(api, 'en');
    return null;
  }
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { createRoot } = await vi.importActual<{
    createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
  }>('react-dom/client');
  const root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
  try {
    await act(async () => root.render(createElement(Probe)));
    await act(async () => state.reload());
    expect(state).toMatchObject({ failed: true, loading: false, countries: [], options: [] });
    await act(async () => {
      state.reload();
      state.reload();
    });
    expect(load).toHaveBeenCalledTimes(3);
    const restored = {
      failed: false,
      loading: false,
      countries: [market],
      options: [{ value: 'XX', label: market.name }],
    };
    expect(state).toMatchObject(restored);
    await act(async () => failOldRequest(new Error('offline')));
    expect(state).toMatchObject(restored);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
