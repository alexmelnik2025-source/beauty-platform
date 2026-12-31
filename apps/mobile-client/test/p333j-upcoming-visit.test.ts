import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ClientApi, type ClientAppointment } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { UpcomingVisitCard } from '../src/screens/UpcomingVisitCard';
import { OpenBooking } from '../src/screens/OpenBooking';
import { PushVisit } from '../src/screens/PushVisit';

vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/screens/VisitScreen', () => ({ VisitScreen: () => null }));

const t = DICTIONARIES.en;
function card(time: unknown) {
  return renderToStaticMarkup(
    createElement(UpcomingVisitCard, {
      visit: {
        date: '2027-07-01',
        time,
        status: 'confirmed',
        canChange: true,
        service: { name: 'Cut', durationMinutes: -10 },
      } as ClientAppointment,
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
}

it.each([{}, null, '  ', '25:75'])('keeps the day and service for invalid time %j', (time) => {
  const html = card(time);
  expect(html).toContain('>Thursday 1 July<');
  expect(html).toContain('>Cut<');
});

it('keeps full accessible action labels and stacks changes at 320px with double text', () => {
  const html = card('09:05');
  expect(html).toContain('09:05 · Thursday 1 July');
  expect(html).toContain('flex-direction:column');
  expect(html).toContain(`aria-label="${t.visit.move}"`);
  expect(html).toContain(`aria-label="${t.visit.cancel}"`);
  const common = { api: new ClientApi('', { get: vi.fn(), set: vi.fn() }), t, onBack: vi.fn() };
  const book = renderToStaticMarkup(
    createElement(OpenBooking, { ...common, slug: 'studio', name: '', onLoaded: vi.fn() }),
  );
  const push = renderToStaticMarkup(
    createElement(PushVisit, {
      ...common,
      id: 'a',
      locale: 'en',
      onBook: vi.fn(),
      onChanged: vi.fn(),
      onSessionEnded: vi.fn(),
    }),
  );
  for (const [markup, back] of [
    [book, t.book.back],
    [push, t.visit.back],
  ] as const) {
    expect(markup).toContain(`aria-label="${back}"`);
    expect(markup).toContain(`aria-label="${t.loading}"`);
  }
});
