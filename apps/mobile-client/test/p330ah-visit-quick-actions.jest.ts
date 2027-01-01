import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Linking, View } from 'react-native';
import { ClientApi, type ClientAppointment } from '../src/api';
import { pl } from '../src/locales/pl';
import { visitCopy } from '../src/locales/visitCopy';
import { VisitQuickActions } from '../src/screens/VisitQuickActions';
import { useLargeText } from '../src/screens/useLargeText';
import { missingCalendarLink, visitCardWords } from '../src/screens/visitCardWords';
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
jest.mock('../src/screens/useLargeText', () => ({ useLargeText: jest.fn() }));

let root: ReturnType<typeof createRoot>;
const api = new ClientApi('', {
  get: jest.fn<() => Promise<null>>(),
  set: jest.fn<() => Promise<void>>(),
});
const visit = {
  id: 'ah',
  status: 'confirmed',
  end: '2099-01-01T10:00:00+01:00',
  salon: { addressLine: 'Test 1', city: 'Warsaw', phone: '+48123456789' },
} as ClientAppointment;
const props = {
  api,
  t: pl,
  locale: 'pl',
  visit,
  calendar: true,
  disabled: false,
  onSessionEnded: jest.fn(),
} as const;
const words = visitCardWords.pl;
const call = words.call + ' ' + visit.salon.phone;
const url = 'https://example.test/visit.ics';

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useLargeText).mockReturnValue(false);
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
    root.render(createElement(VisitQuickActions, { ...props, visit: { ...visit, ...changes } })),
  );
  return jest.mocked(Pressable).mock.calls.map(([p]) => p.accessibilityLabel);
}

async function twice(label: string) {
  const button = jest
    .mocked(Pressable)
    .mock.calls.filter(([p]) => p.accessibilityLabel === label)
    .at(-1)![0];
  expect(button.disabled).toBeFalsy();
  await act(async () => {
    button.onPress!({} as never);
    button.onPress!({} as never);
  });
}

it('keeps salon contacts but omits the calendar after the visit ends', async () => {
  expect(await render({ end: '2020-01-01T00:00:00Z' })).toEqual([words.route, call]);
});

it('does not offer a calendar for a cancelled visit', async () => {
  expect(await render({ status: 'cancelled' })).not.toContain(words.calendar);
});

it('uses only available contact details', async () => {
  expect(
    await render({ salon: { city: 'Warsaw', phone: '  ' } as ClientAppointment['salon'] }),
  ).toEqual([words.route, words.calendar]);
});

it('opens the dialler once per double tap and allows retry', async () => {
  await render();
  await twice(call);
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  expect(Linking.openURL).toHaveBeenCalledWith('tel:+48123456789');
  await twice(call);
  expect(Linking.openURL).toHaveBeenCalledTimes(2);
});

it('reports a dialler failure and releases the button', async () => {
  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error());
  await render();
  await twice(call);
  expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(visitCopy.pl.openLinkError);
  await twice(call);
  expect(Linking.openURL).toHaveBeenCalledTimes(2);
});

it.each(['cancellation', 'leaving the screen'])(
  'ignores a pending link after %s',
  async (reason) => {
    let finish!: (value: { url: string }) => void;
    const request = jest.spyOn(api, 'calendarLink').mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await render();
    await twice(words.calendar);
    expect(request).toHaveBeenCalledTimes(1);
    if (reason === 'cancellation') await render({ status: 'cancelled' });
    else await act(async () => root.render(null));
    await act(async () => finish({ url }));
    expect(Linking.openURL).not.toHaveBeenCalled();
  },
);

it('handles incomplete replies and retries once per pair of taps', async () => {
  const request = jest
    .spyOn(api, 'calendarLink')
    .mockResolvedValueOnce({} as { url: string })
    .mockResolvedValue({ url });
  await render();
  await twice(words.calendar);
  expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(missingCalendarLink.pl);
  await twice(words.calendar);
  expect(request).toHaveBeenCalledTimes(2);
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  expect(Linking.openURL).toHaveBeenCalledWith(url);
});

it('wraps on narrow screens and stacks labelled buttons for enlarged text', async () => {
  expect(await render()).toEqual([words.route, call, words.calendar]);
  expect(jest.mocked(View).mock.calls[1]![0].style).toContainEqual(
    expect.objectContaining({ flexWrap: 'wrap' }),
  );
  await twice(words.route);
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  jest.mocked(useLargeText).mockReturnValue(true);
  jest.mocked(View).mockClear();
  expect(await render()).toEqual([words.route, call, words.calendar]);
  expect(jest.mocked(View).mock.calls[1]![0].style).toContainEqual(
    expect.objectContaining({ flexDirection: 'column' }),
  );
});

it.each([
  'pl',
  'en',
  'uk',
  'ru',
  'tr',
  'sq',
  'lt',
  'de',
  'fr',
  'es',
  'it',
  'pt',
  'lv',
  'et',
  'cs',
  'sk',
  'nl',
  'ro',
  'bg',
  'hr',
  'sl',
  'da',
  'sv',
  'fi',
  'el',
  'hu',
] as const)('has distinct labels and calendar feedback in %s', (locale) => {
  const { route, call, calendar } = visitCardWords[locale];
  const labels = [route, call, calendar, missingCalendarLink[locale]].map((value) => value.trim());
  expect(labels).not.toContain('');
  expect(new Set(labels).size).toBe(4);
});
