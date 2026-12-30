import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, ClientApi, type PublicLocation, type ClientAppointment } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { OpenBooking } from '../src/screens/OpenBooking';
import { PushVisit } from '../src/screens/PushVisit';
import { VisitScreen } from '../src/screens/VisitScreen';
import { Button, ErrorText } from '../src/ui';

jest.mock('react-native', () => ({
  StyleSheet: { create: (s: unknown) => s },
  ScrollView: ({ children }: { children: ReactNode }) => children,
  ActivityIndicator: () => null,
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
}));
jest.mock('../src/screens/VisitScreen', () => ({ VisitScreen: jest.fn(() => null) }));
jest.mock('../src/ui', () => ({
  colors: {},
  Heading: () => null,
  Button: jest.fn(() => null),
  LoadingCards: () => null,
  ErrorText: jest.fn(() => null),
}));

let root: ReturnType<typeof createRoot>;
const transport = jest.fn<typeof fetch>();
const api = new ClientApi('', { get: async () => null, set: async () => {} }, transport);
beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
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
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const t = DICTIONARIES.pl;
const onSessionEnded = jest.fn<() => void>();
const onBack = jest.fn<() => void>();
const onLoaded = jest.fn<(salon: PublicLocation) => void>();
const push = () =>
  act(async () =>
    root.render(
      createElement(PushVisit, {
        api,
        t,
        locale: 'pl',
        id: 'visit',
        onSessionEnded,
        onBack,
        onBook: jest.fn(),
        onChanged: jest.fn(),
      }),
    ),
  );
const book = () =>
  act(async () =>
    root.render(
      createElement(OpenBooking, {
        api,
        t,
        slug: 'studio',
        name: 'Studio',
        onBack,
        onLoaded,
      }),
    ),
  );
const button = (label: string) =>
  jest.mocked(Button).mock.calls.findLast(([p]) => p.label === label)?.[0];
const visit = { id: 'visit' } as ClientAppointment;
const salon = { slug: 'studio' } as PublicLocation;

it('handles repeated pushes without a session once, without reading private data', async () => {
  await push();
  await push();
  expect(onSessionEnded).toHaveBeenCalledTimes(1);
  expect(transport).not.toHaveBeenCalled();
  expect(VisitScreen).not.toHaveBeenCalled();
});

it('leaves loading when the session ends during a successful read', async () => {
  const signedIn = jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  const pending = Promise.withResolvers<ClientAppointment>();
  const read = jest.spyOn(api, 'appointment').mockReturnValue(pending.promise);
  await push();
  await push();
  expect(read).toHaveBeenCalledTimes(1);
  signedIn.mockReturnValue(false);
  await act(async () => pending.resolve(visit));
  expect(onSessionEnded).toHaveBeenCalledTimes(1);
  expect(VisitScreen).not.toHaveBeenCalled();
});

it.each([null, undefined, {}, { id: ' ' }, { id: 42 }])(
  'offers one fresh read for an invalid appointment %j',
  async (data) => {
    jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
    const read = jest
      .spyOn(api, 'appointment')
      .mockResolvedValueOnce(data as ClientAppointment)
      .mockResolvedValueOnce(visit);
    await push();
    expect(VisitScreen).not.toHaveBeenCalled();
    expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(t.error.network);
    const retry = button(t.retry)!;
    await act(async () => {
      retry.onPress();
      retry.onPress();
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(jest.mocked(VisitScreen).mock.lastCall?.[0].visit).toBe(visit);
  },
);

it('shows a deleted visit once without retrying on duplicate notification', async () => {
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  const read = jest.spyOn(api, 'appointment').mockRejectedValue(new ApiError(404, 'deleted'));
  await push();
  await push();
  expect(read).toHaveBeenCalledTimes(1);
  expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(t.error.notFound);
  expect(button(t.retry)).toBeUndefined();
  expect(onSessionEnded).not.toHaveBeenCalled();
  expect(VisitScreen).not.toHaveBeenCalled();
});

it('does not navigate on a late public response after tapping back twice', async () => {
  const pending = Promise.withResolvers<PublicLocation>();
  const read = jest.spyOn(api, 'salon').mockReturnValue(pending.promise);
  await book();
  await book();
  expect(read).toHaveBeenCalledTimes(1);
  const back = button(t.book.back)!;
  await act(async () => {
    back.onPress();
    back.onPress();
    pending.resolve(salon);
  });
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(onLoaded).not.toHaveBeenCalled();
});

it('rejects a different salon and opens the requested public booking once on retry', async () => {
  const read = jest
    .spyOn(api, 'salon')
    .mockResolvedValueOnce({ ...salon, slug: 'other' })
    .mockResolvedValueOnce(salon);
  await book();
  expect(onLoaded).not.toHaveBeenCalled();
  expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(t.error.network);
  const retry = button(t.retry)!;
  await act(async () => {
    retry.onPress();
    retry.onPress();
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(onLoaded).toHaveBeenCalledTimes(1);
  expect(onLoaded).toHaveBeenCalledWith(salon);
});
