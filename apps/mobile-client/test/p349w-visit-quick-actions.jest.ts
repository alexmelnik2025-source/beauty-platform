import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Linking } from 'react-native';
import { ClientApi, type ClientAppointment } from '../src/api';
import { pl } from '../src/locales/pl';
import { VisitQuickActions } from '../src/screens/VisitQuickActions';
import { visitCardWords } from '../src/screens/visitCardWords';
import { ErrorText, Pressable } from '../src/ui';

jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  Linking: { openURL: jest.fn() },
  View: jest.fn(({ children }: { children: ReactNode }) => children),
  Text: () => null,
  StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('../src/ui', () => ({
  Pressable: jest.fn(() => null),
  ErrorText: jest.fn(() => null),
  colors: {},
}));

let root: ReturnType<typeof createRoot>;
const api = new ClientApi('', {
  get: jest.fn<() => Promise<null>>(),
  set: jest.fn<() => Promise<void>>(),
});
const visit = {
  id: 'w',
  status: 'confirmed',
  start: '2099-01-01T10:00:00Z',
  end: '2099-01-01T11:00:00Z',
} as ClientAppointment;
const onSessionEnded = jest.fn();
const url = 'https://example.test/current.ics';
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

async function render(changes: Partial<ClientAppointment> = {}) {
  jest.mocked(Pressable).mockClear();
  await act(async () =>
    root.render(
      createElement(VisitQuickActions, {
        api,
        t: pl,
        locale: 'pl',
        visit: { ...visit, ...changes },
        calendar: true,
        disabled: false,
        onSessionEnded,
      }),
    ),
  );
}

function calendar() {
  const button = jest.mocked(Pressable).mock.lastCall![0];
  expect(button.accessibilityLabel).toBe(visitCardWords.pl.calendar);
  return button;
}

async function pressCalendar() {
  const button = calendar();
  expect(button.disabled).toBeFalsy();
  await act(async () => {
    button.onPress!({} as never);
    button.onPress!({} as never);
  });
}

it('offers no actions without salon details or a valid end time', async () => {
  await render({ end: '' });
  expect(Pressable).not.toHaveBeenCalled();
});

it('opens only the new calendar when the original request finishes after rescheduling', async () => {
  let finish!: (value: { url: string }) => void;
  const request = jest
    .spyOn(api, 'calendarLink')
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValue({ url });
  await render();
  await pressCalendar();
  expect(request).toHaveBeenCalledTimes(1);
  expect(calendar().accessibilityState).toMatchObject({ busy: true, disabled: true });
  await render({ start: '2099-01-01T10:30:00Z' });
  await pressCalendar();
  expect(request).toHaveBeenCalledTimes(2);
  await act(async () => finish({ url: 'https://example.test/old.ics' }));
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  expect(Linking.openURL).toHaveBeenCalledWith(url);
});

it('does not end the session for a rejected request after leaving', async () => {
  let fail!: (cause: Error) => void;
  const request = jest.spyOn(api, 'calendarLink').mockReturnValue(
    new Promise((_, reject) => {
      fail = reject;
    }),
  );
  await render();
  await pressCalendar();
  expect(request).toHaveBeenCalledTimes(1);
  await act(async () => root.render(null));
  await act(async () => fail(new TypeError('offline')));
  expect(onSessionEnded).not.toHaveBeenCalled();
  expect(ErrorText).not.toHaveBeenCalled();
});

it('allows a single retry after a network failure while still signed in', async () => {
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  const request = jest
    .spyOn(api, 'calendarLink')
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValue({ url });
  await render();
  await pressCalendar();
  expect(ErrorText).toHaveBeenCalled();
  expect(Linking.openURL).not.toHaveBeenCalled();
  await pressCalendar();
  expect(request).toHaveBeenCalledTimes(2);
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  expect(onSessionEnded).not.toHaveBeenCalled();
});
