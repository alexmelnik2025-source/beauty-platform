import { createElement, type ReactNode } from 'react';
import { Text, useWindowDimensions, type TextProps } from 'react-native';
import { expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { CalendarGrid } from '../src/CalendarGrid';
import { DICTIONARIES, LOCALES } from '../src/i18n';

vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...web,
    useWindowDimensions: vi.fn(),
    Text: vi.fn((props: TextProps) => createElement(web.Text, props)),
  };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(LOCALES)(
  'keeps long names on one line and speaks the full name and duty at 320 px in %s',
  (locale) => {
    vi.mocked(useWindowDimensions).mockReturnValue({
      width: 320,
      height: 640,
      fontScale: 2,
      scale: 1,
    });
    vi.mocked(Text).mockClear();
    const t = DICTIONARIES[locale];
    const date = '2028-02-29';
    const working = 'Aleksandra Katarzyna Kowalska-Wiśniewska';
    const away = 'Олександра Костянтинівна Мельник-Ковальчук';
    const html = renderToStaticMarkup(
      createElement(CalendarGrid, {
        date,
        t,
        calendar: {
          from: date,
          to: date,
          location: {
            id: 'salon',
            name: 'Salon',
            timezone: 'Europe/Warsaw',
            currency: 'PLN',
            slotStepMinutes: 15,
          },
          staff: [
            {
              id: 'a',
              displayName: working,
              days: [{ date, intervals: [{ start: '09:00', end: '17:00' }] }],
            },
            { id: 'b', displayName: away, days: [] },
          ],
          timeOff: [],
          appointments: [],
          blocks: [],
        },
        salon: {
          orgId: 'org',
          orgName: 'Org',
          locationId: 'salon',
          locationName: 'Salon',
          role: 'owner',
          currency: 'PLN',
          city: 'Warsaw',
        },
        api: new BusinessApi('', { get: vi.fn(), set: vi.fn() }),
        filter: null,
        mine: null,
        targets: [],
        rights: null,
        onAction: vi.fn(),
        onVisit: vi.fn(),
        refresh: vi.fn(),
        lock: vi.fn(),
      }),
    );
    for (const [id, name, status] of [
      ['a', working, '09:00–17:00'],
      ['b', away, t.day.offDuty],
    ] as const) {
      const column = html
        .split('data-testid="calendar-column-' + id + '"')[1]
        ?.split('data-testid="calendar-column-')[0];
      expect(column).toContain('aria-label="' + name + ' · ' + status + '"');
      expect(column).toContain('aria-expanded="false"');
      expect(
        vi.mocked(Text).mock.calls.find(([props]) => props.children === name)?.[0].numberOfLines,
      ).toBe(1);
    }
  },
);
