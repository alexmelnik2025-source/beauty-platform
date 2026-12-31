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
  ActivityIndicator: jest.fn(() => null),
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
const push = (id = 'visit') =>
  act(async () =>
    root.render(
      createElement(PushVisit, {
        api,
        t,
        locale: 'pl',
        id,
        onSessionEnded,
        onBack,
        onBook: jest.fn(),
        onChanged: jest.fn(),
      }),
    ),
  );
const book = (slug = 'studio') =>
  act(async () =>
    root.render(
      createElement(OpenBooking, {
        api,
        t,
        slug,
        name: 'Studio',
        onBack,
        onLoaded,
      }),
    ),
  );
const button = (label: string) =>
  jest.mocked(Button).mock.calls.findLast(([p]) => p.label === label)?.[0];
const visit = {
  id: 'visit',
  salon: { name: 'Studio', city: 'Warszawa', addressLine: 'Polna 1' },
  service: { name: 'Cut' },
  staff: { displayName: 'Anna' },
  coupons: [],
} as unknown as ClientAppointment;

it('ignores a late 401 after another notification opens successfully', async () => {
  const old = Promise.withResolvers<ClientAppointment>();
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  const read = jest
    .spyOn(api, 'appointment')
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce(visit);
  await push('old');
  await push();
  expect(read.mock.calls[0]?.[1]?.aborted).toBe(true);
  await act(async () => old.reject(new ApiError(401, 'expired')));
  expect(onSessionEnded).not.toHaveBeenCalled();
  expect(jest.mocked(VisitScreen).mock.lastCall?.[0].visit).toBe(visit);
  expect(ErrorText).not.toHaveBeenCalled();
});

it('keeps a deleted visit closed when the previous salon finishes loading', async () => {
  const pending = Promise.withResolvers<PublicLocation>();
  jest.spyOn(api, 'salon').mockReturnValueOnce(pending.promise);
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  jest.spyOn(api, 'appointment').mockRejectedValueOnce(new ApiError(404, 'deleted'));
  await book();
  await push();
  await act(async () => pending.resolve({ slug: 'studio' } as PublicLocation));
  expect(onLoaded).not.toHaveBeenCalled();
  expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(t.error.notFound);
  expect(button(t.retry)).toBeUndefined();
  expect(VisitScreen).not.toHaveBeenCalled();
});

it('does not retry or end the session after back and a queued retry', async () => {
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  const read = jest
    .spyOn(api, 'appointment')
    .mockRejectedValueOnce(new TypeError())
    .mockRejectedValueOnce(new ApiError(401, 'expired'));
  await push();
  const back = button(t.visit.back)!;
  const retry = button(t.retry)!;
  await act(async () => {
    back.onPress();
    back.onPress();
    retry.onPress();
  });
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(1);
  expect(onSessionEnded).not.toHaveBeenCalled();
});

it.each([
  { salon: null },
  { service: null },
  { staff: null },
  { coupons: {} },
  { salon: { name: 'Studio' } },
  { staff: undefined },
])('keeps incomplete visit %j out of details', async (partial) => {
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  jest
    .spyOn(api, 'appointment')
    .mockResolvedValueOnce({ ...visit, ...partial } as unknown as ClientAppointment);
  await push();
  expect(VisitScreen).not.toHaveBeenCalled();
  expect(button(t.retry)).toBeDefined();
});

it('rejects broken booking lists and releases the failed request for a double retry', async () => {
  const salon = {
    slug: 'studio',
    services: [],
    categories: [],
    staff: [],
  } as unknown as PublicLocation;
  const read = jest
    .spyOn(api, 'salon')
    .mockResolvedValueOnce({ ...salon, services: undefined } as unknown as PublicLocation)
    .mockResolvedValueOnce(salon);
  await book();
  expect(onLoaded).not.toHaveBeenCalled();
  const retry = button(t.retry)!;
  await act(async () => {
    retry.onPress();
    retry.onPress();
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(onLoaded).toHaveBeenCalledTimes(1);
  expect(onLoaded).toHaveBeenCalledWith(salon);
});

it('opens booking without category groups when the salon omits categories', async () => {
  const salon = { slug: 'studio', services: [{ id: 'cut' }], staff: [] };
  jest.spyOn(api, 'salon').mockResolvedValueOnce(salon as unknown as PublicLocation);
  await book();
  expect(onLoaded).toHaveBeenCalledWith({ ...salon, categories: [] });
});

it.each([null, {}, [null]])('rejects malformed salon categories %j', async (categories) => {
  const salon = { slug: 'studio', services: [], staff: [], categories };
  jest.spyOn(api, 'salon').mockResolvedValueOnce(salon as unknown as PublicLocation);
  await book();
  expect(onLoaded).not.toHaveBeenCalled();
  expect(button(t.retry)).toBeDefined();
});
