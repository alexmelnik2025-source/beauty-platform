import { createElement, useEffect, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type SalonWaitlist } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { SalonReadCache } from '../src/screens/HistoryScreen';
import { WaitlistSection, type DayWaitlistProps } from '../src/screens/WaitlistSection';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useEffect: vi.fn(react.useEffect) };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

afterEach(() => vi.restoreAllMocks());

const date = '2026-12-28';
const entry = {
  id: 'one',
  date,
  status: 'waiting',
  name: 'Anna',
  serviceId: 'cut',
  serviceName: 'Cut',
  createdAt: '2026-12-27T10:00:00Z',
};

it.each([
  ['missing creation time', { ...entry, createdAt: undefined }],
  ['invalid notification time', { ...entry, status: 'notified', notifiedAt: 'invalid' }],
  [
    'invalid offer deadline',
    { ...entry, status: 'offered', offerTime: '15:00', offerExpiresAt: 'invalid' },
  ],
  ['null row', null],
] as const)(
  'rejects a waitlist with %s before caching and allows a fresh read',
  async (_, item) => {
    const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
    const valid = { from: date, items: [] };
    const fetch = vi
      .spyOn(api, 'waitlist')
      .mockResolvedValueOnce({ from: date, items: [item] } as SalonWaitlist)
      .mockResolvedValueOnce(valid);
    const props: DayWaitlistProps = {
      api,
      date,
      today: date,
      reload: 0,
      onBook: vi.fn(),
      t: DICTIONARIES.ru,
      timeZone: 'Europe/Warsaw',
      salon: {
        orgId: 'org',
        orgName: 'Org',
        locationId: 'loc',
        locationName: 'Salon',
        role: 'owner',
        city: 'Warsaw',
        currency: 'PLN',
      },
    };
    const read = vi.spyOn(SalonReadCache.prototype, 'read');
    function mount() {
      // Run the section's lifetime and list effects during server rendering.
      vi.mocked(useEffect)
        .mockImplementationOnce((effect) => {
          effect();
        })
        .mockImplementationOnce((effect) => {
          effect();
        });
      renderToStaticMarkup(createElement(WaitlistSection, props));
      return read.mock.results.at(-1)!.value;
    }
    await expect(mount()).rejects.toBeInstanceOf(ApiError);
    await expect(mount()).resolves.toEqual(valid);
    expect(fetch).toHaveBeenCalledTimes(2);
  },
);
