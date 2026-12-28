import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi, type BookedVisit } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { useVisitChanges } from '../src/screens/visitChanges';

vi.mock('react-native', () => ({ StyleSheet: { create: (styles: unknown) => styles } }));
vi.mock('../src/ui', () => ({ colors: {} }));

let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

async function open() {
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
  const visit = { timezone: 'Europe/Warsaw' } as BookedVisit;
  const api = { appointment: vi.fn(), cancel: vi.fn(), reschedule: vi.fn() };
  let changes!: ReturnType<typeof useVisitChanges>;
  function Panel() {
    changes = useVisitChanges({
      client,
      api,
      visit,
      t: DICTIONARIES.pl,
      onVisit: vi.fn(),
      refresh: vi.fn(),
    });
    return null;
  }
  await act(async () => root.render(createElement(Panel)));
  return {
    freeTimes,
    get state() {
      return changes;
    },
  };
}

const empty = { timezone: 'Europe/Warsaw', serviceId: 'cut', durationMinutes: 30, slots: [] };

it.each([{ slots: null }, {}, { slots: 'invalid' }, new DOMException('Interrupted', 'AbortError')])(
  'allows one retry after an incomplete or interrupted availability response %j',
  async (response) => {
    const panel = await open();
    if (response instanceof DOMException) panel.freeTimes.mockRejectedValueOnce(response);
    else panel.freeTimes.mockResolvedValueOnce(response as unknown as typeof empty);
    panel.freeTimes.mockResolvedValueOnce(empty);
    await act(async () => panel.state.startMoving());
    expect(panel.state.slots).toEqual([]);
    const retry = panel.state.slotFailure?.retry;
    expect(retry).toBeTypeOf('function');
    await act(async () => {
      retry?.();
      retry?.();
    });
    expect(panel.freeTimes).toHaveBeenCalledTimes(2);
    expect(panel.state.slotFailure).toBeNull();
    expect(panel.state.slots).toEqual([]);
  },
);
