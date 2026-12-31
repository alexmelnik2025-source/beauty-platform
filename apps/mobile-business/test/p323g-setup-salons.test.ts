import { createElement, useEffect, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { SalonReadCache } from '../src/screens/HistoryScreen';
import { SalonsScreen, type SalonChoice } from '../src/screens/SalonsScreen';
import { SetupCard, menuLocationCache } from '../src/screens/SetupCard';
vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useEffect: vi.fn(react.useEffect) };
});
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
afterEach(() => vi.restoreAllMocks());

const salon: SalonChoice = {
  orgId: 'p323g',
  locationId: 'one',
  locationName: 'Żółć'.repeat(40),
  orgName: 'Studio',
  city: 'Łódź',
  currency: 'PLN',
  role: 'owner',
};
const t = DICTIONARIES.pl;
function picker(choices: SalonChoice[]) {
  return render(
    createElement(SalonsScreen, {
      t,
      choices,
      onChoose: vi.fn(),
      onCreate: vi.fn(),
      onSignOut: async () => {},
    }),
  );
}
it('offers creation and the empty explanation without memberships', () => {
  const html = picker([]);
  expect(html).toContain(t.salons.none);
  expect(html).toContain(t.salons.create);
});
it.each([1, 20])('keeps full names and distinct descriptions for %i branches', (count) => {
  const choices = Array.from({ length: count }, (_, i) => ({
    ...salon,
    locationId: String(i),
    city: 'City ' + i,
  }));
  const html = picker(choices);
  expect(html).not.toContain(t.salons.create);
  expect(html.split('aria-label="' + salon.locationName + '"')).toHaveLength(count + 1);
  for (const c of choices) {
    const id = 'salon-details-p323g/' + c.locationId;
    expect(html).toContain('aria-describedby="' + id + '"');
    expect(html).toContain('id="' + id + '"');
    expect(html).toContain('Studio · ' + c.city + ' · ' + t.salons.role.owner);
  }
});
it.each([{ onlineBookingEnabled: null }, { onlineBookingEnabled: 'false' }])(
  'retries malformed location %j and accepts empty service and team lists',
  async (invalid) => {
    const choice = { ...salon, locationId: JSON.stringify(invalid) };
    const api = {
      location: vi
        .fn(async (): Promise<unknown> => ({ onlineBookingEnabled: false }))
        .mockResolvedValueOnce(invalid),
      services: async () => [],
      staff: async () => [],
    };
    const read = vi.spyOn(SalonReadCache.prototype, 'read');
    function mount() {
      vi.mocked(useEffect).mockImplementationOnce((effect) => {
        effect();
      });
      const html = render(
        createElement(SetupCard, {
          api: api as unknown as BusinessApi,
          salon: choice,
          t,
          onOpen: vi.fn(),
        }),
      );
      expect(html).toContain('aria-label="' + t.setup.title + ': ' + t.loading + '"');
      return read.mock.results.at(-1)!.value;
    }
    await expect(mount()).rejects.toThrow();
    expect(menuLocationCache.peek(choice, '0')).toBeUndefined();
    await expect(mount()).resolves.toEqual(
      ['services', 'team', 'hours', 'legal', 'online'].map((step) => ({ step, done: false })),
    );
    expect(api.location).toHaveBeenCalledTimes(2);
  },
);
