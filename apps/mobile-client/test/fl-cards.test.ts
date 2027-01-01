import { createElement as h, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { OpenNow } from '../src/OpenNow';
import { DiscountedTime } from '../src/screens/DiscountedTime';
import { FavoritesView } from '../src/screens/FavoritesView';
import { RecentSalons } from '../src/screens/RecentSalons';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const t = DICTIONARIES.pl;
afterEach(() => vi.restoreAllMocks());

it('uses Warsaw opening, closing and midnight boundaries', () => {
  const clock = vi.spyOn(Date, 'now');
  const status = (instant: string, start: string, end: string) => {
    clock.mockReturnValue(Date.parse(instant));
    return render(
      h(OpenNow, {
        t,
        locale: 'pl',
        salon: {
          timezone: 'Europe/Warsaw',
          todayHours: [{ start, end }],
        },
      }),
    );
  };
  expect(status('2026-11-30T21:59:59Z', '23:00', '24:00')).toContain('23:00');
  expect(status('2026-11-30T22:00:00Z', '23:00', '24:00')).toContain(t.salon.openUntilMidnight);
  expect(status('2026-11-30T23:00:00Z', '00:00', '01:00')).toContain('01:00');
  expect(status('2026-12-01T00:00:00Z', '00:00', '01:00')).toContain(t.salon.closedNow);
});

it('shows the favorites empty message and hides an empty recent list', () => {
  expect(
    render(
      h(FavoritesView, {
        t,
        locale: 'pl',
        items: [],
        onOpen: vi.fn(),
        onBook: vi.fn(),
        onRemove: vi.fn(),
      }),
    ),
  ).toContain(t.favorites.empty);
  expect(render(h(RecentSalons, { t, recent: [], onOpen: vi.fn(), onClear: vi.fn() }))).toBe('');
});

it('names the recent salon button and reads the time, original price and discount', () => {
  expect(
    render(
      h(RecentSalons, {
        t,
        recent: [{ slug: 'a', name: 'Salon A' }],
        onOpen: vi.fn(),
        onClear: vi.fn(),
      }),
    ),
  ).toContain('aria-label="Salon A"');
  const slot = render(
    h(DiscountedTime, {
      time: '13:45',
      percent: 15,
      listPrice: '100 zł',
      labels: t.visit,
      disabled: true,
      onPress: vi.fn(),
    }),
  );
  expect(slot).toContain(`aria-label="13:45 · ${t.visit.price} 100 zł · ${t.visit.discount} −15%"`);
  expect(slot).toContain('aria-disabled="true"');
});

it('keeps removal available for an unavailable favorite and omits booking and opening actions', () => {
  const name = 'Salon A';
  const card = render(
    h(FavoritesView, {
      t,
      locale: 'pl',
      onOpen: vi.fn(),
      onBook: vi.fn(),
      onRemove: vi.fn(),
      items: [
        {
          slug: 'a',
          name,
          addressLine: 'Długa 1',
          postalCode: '00-001',
          state: null,
          city: 'Warszawa',
          timezone: 'Europe/Warsaw',
          todayHours: [],
          addedAt: '2026-11-30T10:00:00Z',
          bookable: false,
        },
      ],
    }),
  );
  expect(card).toContain(t.favorites.notBookable);
  expect(card).toContain(`aria-label="${t.favorites.remove}: ${name}"`);
  expect(card).not.toContain(`aria-label="${t.salon.book}: ${name}"`);
  expect(card).not.toContain(`aria-label="${t.favorites.open}: ${name}"`);
});
