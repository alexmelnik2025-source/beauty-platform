import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type ClientAppointment } from '../src/api';
import { pl } from '../src/locales/pl';
import { PushVisit } from '../src/screens/PushVisit';
import { VisitScreen } from '../src/screens/VisitScreen';
import { Button, ErrorText, LoadingCards } from '../src/ui';

vi.mock('react-native', () => ({
  ScrollView: ({ children }: { children: ReactNode }) => children,
  View: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/screens/VisitScreen', () => ({ VisitScreen: vi.fn(() => null) }));
vi.mock('../src/screens/OfflineVisit', () => ({ OfflineVisit: () => null }));
vi.mock('../src/ui', () => ({
  Button: vi.fn(() => null),
  ErrorText: vi.fn(() => null),
  LoadingCards: vi.fn(() => null),
}));

// The leaf controls render no DOM. React still owns effects, updates and unmounting.
const { createRoot } = await vi.importActual<{
  createRoot(container: unknown): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
function createTestRoot() {
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  return createRoot(
    Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument }),
  );
}
let root: ReturnType<typeof createTestRoot>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  root = createTestRoot();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

function scenario() {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const appointment = vi.spyOn(api, 'appointment');
  const onSessionEnded = vi.fn();
  const props = {
    api,
    t: pl,
    locale: 'pl' as const,
    id: 'push-visit',
    onSessionEnded,
    onBook: vi.fn(),
    onChanged: vi.fn(),
    onBack: vi.fn(),
  };
  const open = (id = props.id) =>
    act(async () => root.render(createElement(PushVisit, { ...props, id })));
  return { api, appointment, onSessionEnded, open };
}
const visit = { id: 'push-visit' } as ClientAppointment;

it('opens the appointment named by the push after loading it', async () => {
  const { api, open, appointment } = scenario();
  vi.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  const pending = Promise.withResolvers<ClientAppointment>();
  appointment.mockReturnValue(pending.promise);
  await open();
  expect(appointment.mock.calls).toEqual([[visit.id, expect.any(AbortSignal)]]);
  expect(appointment.mock.calls[0]?.[1]?.aborted).toBe(false);
  expect(vi.mocked(LoadingCards).mock.lastCall?.[0].label).toBe(pl.loading);
  expect(VisitScreen).not.toHaveBeenCalled();
  await act(async () => pending.resolve(visit));
  expect(vi.mocked(VisitScreen).mock.lastCall?.[0].visit).toBe(visit);
});

it('shows a network error and retries the same appointment', async () => {
  const { api, appointment, open, onSessionEnded } = scenario();
  vi.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  appointment.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(visit);
  await open();
  expect(vi.mocked(ErrorText).mock.lastCall?.[0].children).toBe(pl.error.network);
  const retry = vi.mocked(Button).mock.calls.find(([p]) => p.label === pl.retry);
  expect(retry).toBeDefined();
  await act(async () => retry![0].onPress());
  expect(appointment.mock.calls).toEqual([
    [visit.id, expect.any(AbortSignal)],
    [visit.id, expect.any(AbortSignal)],
  ]);
  expect(appointment.mock.calls[1]?.[1]?.aborted).toBe(false);
  expect(vi.mocked(VisitScreen).mock.lastCall?.[0].visit).toBe(visit);
  expect(onSessionEnded).not.toHaveBeenCalled();
});

it('reports an expired session when loading the appointment fails', async () => {
  const { appointment, open, onSessionEnded } = scenario();
  appointment.mockRejectedValueOnce(new Error('signed out'));
  await open();
  expect(onSessionEnded).toHaveBeenCalledTimes(1);
  expect(ErrorText).not.toHaveBeenCalled();
});

it('ignores a late response from the push after leaving the screen', async () => {
  const { appointment, open, onSessionEnded } = scenario();
  const pending = Promise.withResolvers<ClientAppointment>();
  appointment.mockReturnValue(pending.promise);
  await open();
  await act(async () => root.render(null));
  await act(async () => pending.reject(new Error('signed out')));
  expect(onSessionEnded).not.toHaveBeenCalled();
  expect(VisitScreen).not.toHaveBeenCalled();
});

it('keeps a late successful response from opening the previous push visit', async () => {
  const { api, appointment, open } = scenario();
  vi.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  const old = Promise.withResolvers<ClientAppointment>();
  const current = Promise.withResolvers<ClientAppointment>();
  appointment.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  await open('previous');
  await open(visit.id);
  await act(async () => old.resolve({ ...visit, id: 'previous' }));
  expect(VisitScreen).not.toHaveBeenCalled();
  await act(async () => current.resolve(visit));
  expect(vi.mocked(VisitScreen).mock.lastCall?.[0].visit).toBe(visit);
});
