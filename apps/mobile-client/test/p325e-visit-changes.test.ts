import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi, type BookedVisit } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { CancelVisit, MoveVisit, useVisitChanges } from '../src/screens/visitChanges';

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: 'div',
  Text: 'span',
  ScrollView: 'section',
}));
vi.mock('../src/ui', () => ({ colors: {}, Button: ({ label }: { label: string }) => label }));
vi.mock('../src/screens/useLargeText', () => ({ useLargeText: () => true }));

const slot = {
  start: '2030-12-31T23:00:00Z',
  date: '2031-01-01',
  time: '00:00',
  staffIds: ['ola'],
  discountPercent: null,
};
const visit = {
  ...slot,
  id: 'visit',
  start: '2030-12-31T22:30:00Z',
  date: '2030-12-31',
  time: '23:30',
  timezone: 'Europe/Warsaw',
  status: 'confirmed',
  canChange: true,
  staff: { id: 'ola', displayName: 'Ola' },
} as unknown as BookedVisit;
const t = DICTIONARIES.pl;
let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function open(current = visit) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
  const client = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const freeTimes = vi.spyOn(client, 'freeTimes');
  const api = { appointment: vi.fn(), cancel: vi.fn(), reschedule: vi.fn() };
  const onVisit = vi.fn();
  let changes!: ReturnType<typeof useVisitChanges>;
  function Panel() {
    changes = useVisitChanges({ client, api, visit: current, t, onVisit, refresh: vi.fn() });
    return null;
  }
  await act(async () => root.render(createElement(Panel)));
  return {
    api,
    onVisit,
    freeTimes,
    get state() {
      return changes;
    },
  };
}

it.each(['cancel', 'move'])('checks an incomplete %s before reporting success', async (action) => {
  const panel = await open();
  const cancel = action === 'cancel';
  const send = cancel ? panel.api.cancel : panel.api.reschedule;
  send.mockResolvedValueOnce(cancel ? null : visit);
  const updated = cancel
    ? { ...visit, status: 'cancelled', canChange: false }
    : { ...visit, ...slot };
  panel.api.appointment
    .mockResolvedValueOnce({ id: visit.id, status: updated.status, start: updated.start })
    .mockResolvedValueOnce(updated);
  const confirm = () => (cancel ? panel.state.cancel() : panel.state.move(slot));
  await act(confirm);
  expect(panel.onVisit).not.toHaveBeenCalled();
  expect(panel.state.done).toBe('');
  expect(panel.state.changeFailure).toBe('network');
  await act(confirm);
  expect(send).toHaveBeenCalledTimes(1);
  expect(panel.onVisit.mock.calls).toEqual([[updated]]);
});

it('recomputes the salon day on retry across Warsaw midnight', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2030-12-31T22:59:59Z'));
  const panel = await open();
  panel.freeTimes
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce({
      timezone: visit.timezone,
      serviceId: 'cut',
      durationMinutes: 30,
      slots: [slot],
    });
  await act(async () => panel.state.startMoving());
  vi.setSystemTime(new Date(slot.start));
  await act(async () => {
    panel.state.slotFailure?.retry?.();
  });
  expect(panel.freeTimes.mock.calls.map(([, from]) => from)).toEqual([visit.date, slot.date]);
  expect(panel.state.slots).toEqual([slot]);
});

it('never loads availability in the device zone when the salon zone is missing', async () => {
  const panel = await open({ ...visit, timezone: undefined } as unknown as BookedVisit);
  await act(async () => panel.state.startMoving());
  expect(panel.freeTimes).not.toHaveBeenCalled();
  expect(panel.state.slotFailure?.message).toBe(t.error.generic);
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'renders incomplete details and full long names with large text in %s',
  async (locale) => {
    const panel = await open();
    const props = { changes: panel.state, locale, t: DICTIONARIES[locale] };
    const partial = { ...visit, staff: null, time: undefined } as unknown as BookedVisit;
    expect(
      renderToStaticMarkup(createElement(CancelVisit, { ...props, visit: partial })),
    ).not.toContain('{time}');
    expect(
      renderToStaticMarkup(createElement(MoveVisit, { ...props, visit: partial })),
    ).not.toContain('{staff}');
    const displayName = 'Żółć'.repeat(80);
    const html = renderToStaticMarkup(
      createElement(MoveVisit, {
        ...props,
        visit: { ...visit, staff: { ...visit.staff, displayName } },
      }),
    );
    expect(html).toContain(displayName);
  },
);
