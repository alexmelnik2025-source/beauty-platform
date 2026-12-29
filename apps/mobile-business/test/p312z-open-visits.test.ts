import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { OpenVisits } from '../src/api';
import { dateRange, dayTitle } from '../src/day';
import { DICTIONARIES, LOCALES } from '../src/i18n';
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
  function screen(data: OpenVisits) {
    return renderToStaticMarkup(
      createElement(OpenVisitsScreen, {
        state: { list: data, failure: null, loading: false, load: vi.fn(), more: vi.fn() },
        t,
        locale,
        showStaff: true,
        offset: { current: 0 },
        onVisit: vi.fn(),
        onBack: vi.fn(),
      }),
    );
  }

  it('keeps loaded rows in order when the day summary misses a day', () => {
    const html = screen({ ...list, days: days.slice(1) });
    expect(html.match(/>Ada</g)).toHaveLength(2);
    expect(html).toContain(' · 3<');
    expect(html.indexOf('>Ada<')).toBeLessThan(html.indexOf(' · 3<'));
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
    const html = screen({
      ...list,
      visits: [visit, { ...previous, date: '2026-02-30' }, { ...previous, appointmentId: '' }],
    });
    expect(html).toContain(t.notifications.openVisits.loadError);
    expect(html).toContain(t.retry);
    expect(html.match(/>Ada</g)).toHaveLength(1);
  });

  it('keeps the short label for a unique visit', () => {
    expect(screen({ ...list, visits: [visit] })).toContain('aria-label="00:00, Ada, Cut, Ewa"');
  });

  it('identifies otherwise identical midnight buttons by salon day', () => {
    const html = screen(list);
    for (const { date } of list.visits) {
      expect(html).toContain(`aria-label="${dayTitle(date, locale)}, 00:00, Ada, Cut, Ewa"`);
    }
  });
});
