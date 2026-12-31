import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ClientAppointment } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { UpcomingVisitCard } from '../src/screens/UpcomingVisitCard';

vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));

const t = DICTIONARIES.en;
const service = 'Deep conditioning and scalp treatment '.repeat(5).trim();
const salon = 'Warsaw Hair Studio '.repeat(7).trim();

it.each([null, undefined, { displayName: '  ' }])(
  'keeps long visit details and accessible actions at 320px and 200%% without a named stylist (%j)',
  (staff) => {
    const visit = {
      date: '2027-07-01',
      time: '09:15',
      status: 'confirmed',
      canChange: true,
      timezone: 'Europe/Warsaw',
      changeableUntil: '2027-06-30T12:00:00Z',
      service: { name: service, durationMinutes: 90 },
      salon: { name: salon, city: 'Warszawa' },
      staff,
    } as ClientAppointment;
    const html = renderToStaticMarkup(
      createElement(UpcomingVisitCard, {
        visit,
        t,
        locale: 'en',
        quickActions: null,
        changes: {
          busy: false,
          startMoving: vi.fn(),
          askCancel: vi.fn(),
        } as unknown as ComponentProps<typeof UpcomingVisitCard>['changes'],
      }),
    );
    expect(html).toContain('>09:15 · Thursday 1 July<');
    expect(html).toContain(`>${service} · 90 ${t.visits.minutes}<`);
    expect(html).toContain(`>${salon}<`);
    expect(html).toContain('>Warszawa<');
    expect(html).toContain('flex-direction:column');
    for (const label of [t.visit.move, t.visit.cancel])
      expect(html).toContain(`aria-label="${label}"`);
  },
);
