import { createElement, useEffect, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { SalonReadCache } from '../src/screens/HistoryScreen';
import { SetupCard, menuLocationCache } from '../src/screens/SetupCard';
import { salonChoiceDetails, salonChoiceName } from '../src/screens/salonChoiceDetails';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useEffect: vi.fn(react.useEffect) };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

afterEach(() => vi.restoreAllMocks());

const choice = { locationName: ' Studio ', orgName: ' Group ', city: ' Łódź ' };

it('falls back to the company without repeating it when the branch name is missing', () => {
  const salon = { ...choice, locationName: null } as unknown as typeof choice;
  expect(salonChoiceName(salon)).toBe('Group');
  expect(salonChoiceDetails(salon, 'Owner')).toBe('Łódź · Owner');
});

it('keeps only available details when company and city are malformed', () => {
  const salon = { locationName: ' Studio ', city: 42 } as unknown as typeof choice;
  expect(salonChoiceName(salon)).toBe('Studio');
  expect(salonChoiceDetails(salon, 'Owner')).toBe('Owner');
});

it('omits a non-text city without losing the company', () => {
  const salon = { ...choice, city: 42 } as unknown as typeof choice;
  expect(salonChoiceDetails(salon, 'Owner')).toBe('Group · Owner');
});

it.each(['location', 'services', 'staff', 'workingHours'] as const)(
  'allows retry instead of caching incomplete %s as unfinished steps',
  async (field) => {
    const salon = {
      ...choice,
      orgId: 'org',
      locationId: 'loc',
      role: 'owner' as const,
      currency: 'PLN',
    };
    const api = {
      location: vi.fn(async () => ({ onlineBookingEnabled: true })),
      services: vi.fn(async () => [{ id: 's', active: true }]),
      staff: vi.fn(async () => [{ id: 'p', active: true, serviceIds: ['s'] }]),
      workingHours: vi.fn(async () => ({ weekly: [] })),
    };
    api[field].mockResolvedValueOnce((field === 'workingHours' ? {} : null) as never);
    const read = vi.spyOn(SalonReadCache.prototype, 'read');
    function mount() {
      vi.mocked(useEffect).mockImplementationOnce((effect) => {
        effect();
      });
      renderToStaticMarkup(
        createElement(SetupCard, {
          api: api as unknown as BusinessApi,
          salon,
          t: DICTIONARIES.pl,
          onOpen: vi.fn(),
        }),
      );
      return read.mock.results.at(-1)!.value;
    }
    await expect(mount()).rejects.toThrow();
    if (field === 'location') expect(menuLocationCache.peek(salon, '0')).toBeUndefined();
    await expect(mount()).resolves.toContainEqual({ step: 'hours', done: false });
    expect(api[field]).toHaveBeenCalledTimes(2);
  },
);
