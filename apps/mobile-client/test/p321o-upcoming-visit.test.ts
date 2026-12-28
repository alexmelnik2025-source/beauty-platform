import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { ClientAppointment, Locale } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { UpcomingVisitCard } from '../src/screens/UpcomingVisitCard';

vi.mock('react-native', () => vi.importActual('react-native-web'));

afterEach(() => {
  vi.useRealTimers();
});

function render(overrides: Record<string, unknown>, locale: Locale = 'en') {
  const visit = {
    status: 'confirmed',
    date: '2027-07-01',
    time: '00:20',
    timezone: 'Europe/Warsaw',
    start: '2027-06-30T22:20:00Z',
    end: '2027-06-30T22:50:00Z',
    changeableUntil: '2027-06-30T22:10:00Z',
    canChange: true,
    service: { name: 'Cut', durationMinutes: 30 },
    ...overrides,
  } as ClientAppointment;
  return renderToStaticMarkup(
    createElement(UpcomingVisitCard, {
      visit,
      locale,
      t: DICTIONARIES[locale],
      changes: {
        busy: false,
        startMoving: () => undefined,
        askCancel: () => undefined,
      } as ComponentProps<typeof UpcomingVisitCard>['changes'],
      quickActions: null,
    }),
  );
}

it('keeps the summer deadline on today’s salon date while UTC is still in June', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2027-06-30T22:05:00Z'));
  const html = render({ staff: null });
  expect(html).toContain('00:20 · Thursday 1 July');
  expect(html).toContain('Change or cancel until 1 Jul, 00:10');
  expect(html).toContain('aria-label="' + DICTIONARIES.en.visit.move + '"');
});

it('does not offer changes on a cancelled visit with stale change permissions', () => {
  const html = render({ status: 'cancelled' });
  expect(html).not.toContain('role="button"');
  expect(html).not.toContain('Change or cancel until');
  expect(html).not.toContain(DICTIONARIES.en.visit.tooLateHint);
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'omits a blank staff name without leaving an empty detail in %s',
  (locale) => {
    expect(render({ staff: { displayName: '   ' } }, locale)).toContain(
      `>Cut · 30 ${DICTIONARIES[locale].visits.minutes}<`,
    );
  },
);

it('keeps the address and service when names in a partial response are malformed', () => {
  const html = render({ salon: { name: {}, city: 'Warszawa' }, staff: { displayName: {} } });
  expect(html).toContain('>Warszawa<');
  expect(html).toContain('>Cut · 30 min<');
  expect(html).not.toContain('[object Object]');
});
