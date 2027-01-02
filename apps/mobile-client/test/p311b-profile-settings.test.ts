import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type ClientPerson } from '../src/api';
import { pl } from '../src/locales/pl';
import { ProfileSettings } from '../src/screens/ProfileSettings';
import { tokenStore } from '../src/storage';

let toggle: { value: boolean; disabled: boolean; onValueChange(value: boolean): Promise<void> };
let retry: (() => void) | undefined;
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
  Switch: (props: typeof toggle) => {
    toggle = props;
    return null;
  },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: () => null,
  ErrorText: () => null,
  Button: ({ onPress }: { onPress: () => void }) => {
    retry = onPress;
    return null;
  },
}));
vi.mock('../src/storage', () => ({ tokenStore: { get: vi.fn() } }));
vi.mock('../src/LanguageRow', () => ({ LanguageRow: () => null }));
vi.mock('../src/screens/MarketAddress', () => ({ MarketAddress: () => null }));
vi.mock('../src/screens/profile/ProfileIcon', () => ({ ProfileIcon: () => null }));
vi.mock('../src/myData', () => ({ saveMyData: vi.fn() }));

const person = {
  id: 'b',
  email: 'b@example.test',
  locale: 'pl' as const,
  receiveVisitSummary: false,
};
let root: Root;
let api: ClientApi;
beforeEach(() => {
  retry = undefined;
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
  api = new ClientApi('', tokenStore);
  vi.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  vi.mocked(tokenStore.get).mockResolvedValue(null);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

async function renderSettings() {
  await act(async () =>
    root.render(
      createElement(ProfileSettings, {
        api,
        locale: 'pl',
        t: pl,
        onLocale: vi.fn(),
        onAppearance: () => {},
        onDeleteAccount: () => {},
        onSignOut: vi.fn(),
        onSessionEnded: vi.fn(),
        busy: new Set<string>(),
        runAction: vi.fn(),
      }),
    ),
  );
}

it.each([
  {},
  { ...person, receiveVisitSummary: 'false' },
  { ...person, receiveVisitSummary: null },
])('keeps invalid profile %j unavailable until a successful retry', async (invalid) => {
  vi.mocked(tokenStore.get).mockResolvedValue('session');
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(invalid))
      .mockResolvedValueOnce(Response.json(person)),
  );
  await renderSettings();
  expect(toggle.disabled).toBe(true);
  expect(retry).toBeDefined();
  await act(async () => retry!());
  expect(toggle.disabled).toBe(false);
  expect(toggle.value).toBe(false);
});

it('does not confirm an interrupted opt-in from a profile missing the preference', async () => {
  const partial = { id: person.id, email: person.email, locale: person.locale };
  vi.spyOn(api, 'me')
    .mockResolvedValueOnce(person)
    .mockResolvedValueOnce(partial as ClientPerson);
  const save = vi
    .spyOn(api, 'setReceiveVisitSummary')
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce({ ...person, receiveVisitSummary: true });
  await renderSettings();
  await act(async () => toggle.onValueChange(true));
  expect(toggle.value).toBe(false);
  expect(retry).toBeDefined();
  await act(async () => retry!());
  expect(save.mock.calls).toEqual([[true], [true]]);
  expect(toggle.value).toBe(true);
});

it.each([{}, person])(
  'offers retry when the save response does not confirm the requested setting: %j',
  async (reply) => {
    vi.spyOn(api, 'me').mockResolvedValue(person);
    const save = vi
      .spyOn(api, 'setReceiveVisitSummary')
      .mockResolvedValueOnce(reply as ClientPerson)
      .mockResolvedValueOnce({ ...person, receiveVisitSummary: true });
    await renderSettings();
    await act(async () => toggle.onValueChange(true));
    expect(toggle.value).toBe(false);
    expect(retry).toBeDefined();
    await act(async () => retry!());
    expect(save.mock.calls).toEqual([[true], [true]]);
    expect(toggle.value).toBe(true);
  },
);

it('waits for an in-flight save before reading the setting on return to profile', async () => {
  let saved = person;
  const read = vi.spyOn(api, 'me').mockImplementation(async () => saved);
  const pending = Promise.withResolvers<ClientPerson>();
  vi.spyOn(api, 'setReceiveVisitSummary').mockReturnValue(pending.promise);
  await renderSettings();
  await act(async () => {
    void toggle.onValueChange(true);
  });
  await act(async () => root.render(null));
  await renderSettings();
  expect(toggle.disabled).toBe(true);
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => {
    saved = { ...person, receiveVisitSummary: true };
    pending.resolve(saved);
  });
  expect(toggle.disabled).toBe(false);
  expect(toggle.value).toBe(true);
});
