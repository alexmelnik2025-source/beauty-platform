import { expect, it, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { DICTIONARIES } from '../src/i18n';
import { VisitScreen } from '../src/screens/VisitScreen';
import { ClientApi, type ClientAppointment } from '../src/api';
import { VisitCard, updateListedVisit } from '../src/screens/VisitsScreen';

vi.mock('../src/storage', () => ({ tokenStore: { get: vi.fn() } }));
vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/WishPhotosPicker', () => ({ VisitPhotos: () => null }));

function appointment(id: string, hour: number): ClientAppointment {
  const date = '2027-01-05';
  const time = String(hour).padStart(2, '0') + ':00';
  return {
    id,
    date,
    time,
    start: date + 'T' + time + ':00Z',
    end: date + 'T' + time.slice(0, 2) + ':45:00Z',
    service: { id: 'cut', name: 'Cut', durationMinutes: 45, priceGrosze: 8000 },
    staff: { id: 'ola', displayName: 'Ola' },
    salon: {
      name: 'Studio',
      slug: 'studio',
      addressLine: '',
      postalCode: '',
      state: null,
      city: '',
      phone: null,
    },
    timezone: 'UTC',
    currency: 'PLN',
    status: 'confirmed',
    awaitingApproval: false,
    changeableUntil: '2027-01-04T09:00:00Z',
    canChange: true,
    canChangeWishes: false,
    wishes: { mood: null, drink: null, note: null },
    wishQuestions: { mood: false, drinks: [], note: false },
    coupons: [],
    discountGrosze: 0,
    canRate: false,
    bookAgain: null,
  };
}

it('keeps the confirmed time in list order and removes only the cancelled row before reloading', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2027-01-01T10:00:00Z'));
    const original = appointment('a', 9);
    const other = appointment('b', 10);
    const moved = appointment('a', 11);
    const list = { tab: 'upcoming' as const, items: [original, other], waitlist: [], mine: [] };
    const afterMove = updateListedVisit(list, moved);
    expect(afterMove.items).toEqual([other, moved]);
    expect(updateListedVisit(afterMove, { ...moved, status: 'cancelled' }).items).toEqual([other]);
    expect(list.items).toEqual([original, other]);
  } finally {
    vi.useRealTimers();
  }
});

it('omits the visit QR control from both the upcoming card and its detail screen', async () => {
  const { renderToStaticMarkup } = await vi.importActual<{
    renderToStaticMarkup(node: ReactNode): string;
  }>('react-dom/server');
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2027-01-01T10:00:00Z'));
    const props = {
      api: new ClientApi('', { get: vi.fn(), set: vi.fn() }),
      visit: appointment('a', 9),
      t: DICTIONARIES.pl,
      locale: 'pl' as const,
    };
    for (const screen of [
      createElement(VisitCard, { ...props, past: false, onBook: vi.fn(), onOpen: vi.fn() }),
      createElement(VisitScreen, {
        ...props,
        onBack: vi.fn(),
        onBook: vi.fn(),
        onChanged: vi.fn(),
        onSessionEnded: vi.fn(),
      }),
    ]) {
      const html = renderToStaticMarkup(screen);
      if (screen.type === VisitCard) {
        expect(html).not.toContain(props.t.visit.move);
        expect(html).not.toContain(props.t.visits.status.confirmed);
        expect(html).toContain('09:00 · Cut');
        expect(html).toContain('Ola · Studio');
      } else expect(html).toContain(props.t.visit.move);
      expect(html).not.toContain('Kod QR');
    }
  } finally {
    vi.useRealTimers();
  }
});
