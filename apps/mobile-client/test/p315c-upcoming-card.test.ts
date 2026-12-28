import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { ClientAppointment, Locale } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { UpcomingVisitCard, ShareIconButton } from '../src/screens/UpcomingVisitCard';

vi.mock('react-native', () => vi.importActual('react-native-web'));

const visit = {
  status: 'confirmed',
  date: '2027-01-01',
  time: '00:05',
  timezone: 'Europe/Warsaw',
  start: '2026-12-31T23:05:00Z',
  end: '2026-12-31T23:35:00Z',
  canChange: true,
  changeableUntil: '2026-12-31T23:00:00Z',
  service: { name: 'Cut', durationMinutes: 30 },
  staff: { displayName: 'Anna' },
  salon: { name: 'Studio', addressLine: 'Polna 1', city: 'Warszawa' },
} as ClientAppointment;

function render(data: Record<string, unknown> = {}, locale: Locale = 'en', busy = false) {
  return renderToStaticMarkup(
    createElement(UpcomingVisitCard, {
      visit: { ...visit, ...data },
      locale,
      t: DICTIONARIES[locale],
      changes: { busy, startMoving: () => undefined, askCancel: () => undefined } as ComponentProps<
        typeof UpcomingVisitCard
      >['changes'],
      quickActions: null,
    }),
  );
}

afterEach(() => {
  vi.useRealTimers();
});

it('shows tomorrow in Warsaw and converts the change deadline across UTC midnight', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-31T22:59:00Z'));
  const html = render();
  expect(html).toContain('00:05 · Friday 1 January');
  expect(html).toContain('Change or cancel until 1 Jan, 00:00');
  expect(html).toContain('Polna 1, Warszawa');
});

it('keeps today’s visit after local midnight and hides changes once the deadline passes', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-31T23:01:00Z'));
  const html = render({ canChange: false });
  expect(html).toContain('00:05 · Friday 1 January');
  expect(html).toContain(DICTIONARIES.en.visit.tooLateHint);
  expect(html).not.toContain('role="button"');
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'labels both actions and pending approval in %s',
  (locale) => {
    const t = DICTIONARIES[locale];
    const html = render({ awaitingApproval: true }, locale);
    expect(html).toContain(t.visits.waiting);
    expect(html).toContain('role="heading"');
    expect(html).toContain(`aria-label="${t.visit.move}"`);
    expect(html).toContain(`aria-label="${t.visit.cancel}"`);
  },
);

it('keeps the city when the street is missing', () => {
  expect(render({ salon: { name: 'Studio', city: 'Warszawa' } })).toContain('>Warszawa<');
});

it('keeps available details without a staff member or duration', () => {
  const html = render({ staff: null, service: { name: 'Cut' } });
  expect(html).toContain('>Cut<');
  expect(html).not.toContain('undefined');
});

it('keeps salon details without a service', () => {
  expect(render({ service: null })).toContain('>Anna<');
});

it('disables both changes while busy and exposes the busy share button', () => {
  expect(render({}, 'en', true).match(/aria-disabled="true"/g)).toHaveLength(2);
  const html = renderToStaticMarkup(
    createElement(ShareIconButton, { label: 'Share visit', busy: true, onPress: vi.fn() }),
  );
  expect(html).toContain('aria-label="Share visit"');
  expect(html).toContain('aria-busy="true"');
  expect(html).toContain('aria-disabled="true"');
});

it('does not use the device timezone for a missing salon timezone', () => {
  expect(render({ timezone: undefined })).toContain('Change or cancel until —');
});

it('keeps the visit time without salon details', () => {
  expect(render({ salon: null })).toContain('00:05 · Friday 1 January');
});

it('omits a missing duration without losing the service and staff', () => {
  expect(render({ service: { name: 'Cut' } })).toContain('>Cut · Anna<');
});
