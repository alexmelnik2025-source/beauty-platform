import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { OpenVisits } from '../src/api';
import { dateRange } from '../src/day';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { OpenVisitsDay } from '../src/screens/OpenVisitsDay';
import { OpenVisitsCard, OpenVisitsScreen } from '../src/screens/OpenVisitsScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const visit = {
  appointmentId: 'a',
  date: '2027-01-01',
  time: '00:00',
  customerName: 'Ada',
  serviceName: 'Cut',
  staffName: 'Ewa',
};
const previous = { ...visit, appointmentId: 'b', date: '2026-12-31' };
const days = [
  { date: visit.date, count: 1 },
  { date: previous.date, count: 3 },
];
const list = { total: 4, days, visits: [visit, previous] };

describe.each(LOCALES)('open visits in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const props = (data: OpenVisits) => ({
    state: { list: data, failure: null, loading: false, load: vi.fn(), more: vi.fn() },
    t,
    locale,
    showStaff: true,
    offset: { current: 0 },
    onBack: vi.fn(),
  });
  const screen = (data: OpenVisits) =>
    renderToStaticMarkup(createElement(OpenVisitsScreen, { ...props(data), onDay: vi.fn() }));
  const dayScreen = (data: OpenVisits, date: string) =>
    renderToStaticMarkup(
      createElement(OpenVisitsDay, {
        ...props(data),
        date,
        staff: null,
        onStaff: vi.fn(),
        onVisit: vi.fn(),
      }),
    );

  it('keeps loaded days in order when the day summary misses a day', () => {
    const html = screen({ ...list, days: days.slice(1) });
    const day = (date: string) => html.indexOf('>' + dateRange(date, date, locale) + '<');
    expect(html.match(/role="listitem"/g)).toHaveLength(2);
    expect(day(visit.date)).toBeGreaterThan(-1);
    expect(day(visit.date)).toBeLessThan(day(previous.date));
    expect(html).toContain('>3<');
    expect(html).not.toContain('>Ada<');
  });

  it('skips malformed summary dates on the notification card', () => {
    const html = renderToStaticMarkup(
      createElement(OpenVisitsCard, {
        list: { ...list, days: [{ date: '', count: 1 }, ...days] },
        t,
        locale,
        onOpen: vi.fn(),
      }),
    );
    expect(html).toContain(dateRange(visit.date, visit.date, locale));
  });

  it('offers retry for unusable rows while keeping valid visits available', () => {
    const broken = {
      ...list,
      visits: [visit, { ...previous, date: '2026-02-30' }, { ...previous, appointmentId: '' }],
    };
    expect(screen(broken)).toContain(t.retry);
    const html = dayScreen(broken, visit.date);
    expect(html).toContain(t.notifications.openVisits.loadError);
    expect(html).toContain(t.retry);
    expect(html.match(/>Ada</g)).toHaveLength(1);
  });

  it('opens the visits of one day only, first thing at midnight', () => {
    for (const { date } of list.visits) {
      const html = dayScreen(list, date);
      expect(html).toContain('>' + dateRange(date, date, locale) + '<');
      expect(html.match(/aria-label="00:00, Ada, Cut, Ewa"/g)).toHaveLength(1);
    }
  });
});
