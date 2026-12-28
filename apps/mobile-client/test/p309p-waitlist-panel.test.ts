import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  ClientApi,
  type PublicLocation,
  type WaitlistJoined,
  type ClientWaitlistEntry,
} from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { WaitlistPanel } from '../src/screens/WaitlistPanel';
import { Button, FieldInput, Pressable } from '../src/ui';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  Text: () => null,
  View: ({ children }: { children: ReactNode }) => children,
  ScrollView: ({ children }: { children: ReactNode }) => children,
  Switch: () => null,
}));
vi.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/ui', () => ({
  Pressable: vi.fn(() => null),
  FieldInput: vi.fn(() => null),
  Button: vi.fn(() => null),
  ErrorText: () => null,
  colors: {},
  switchTouchTarget: {},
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

const date = '2027-01-15';
const t = DICTIONARIES.en;
const day = () => vi.mocked(Pressable).mock.lastCall![0];

it.each([
  { alreadyWaiting: 'false' },
  { alreadyWaiting: false, date: '2027-01-16' },
  { alreadyWaiting: false, status: 'cancelled' },
])('checks the saved date before retrying an ambiguous join response %j', async (response) => {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const write = vi
    .spyOn(api, 'joinWaitlist')
    .mockResolvedValue(response as unknown as WaitlistJoined);
  const salon = { slug: 'studio' } as PublicLocation;
  const read = vi.spyOn(api, 'waitlist').mockResolvedValue({
    items: [
      {
        salon: { slug: salon.slug, name: 'Studio', timezone: 'Europe/Warsaw' },
        serviceId: 'cut',
        staffId: null,
        date,
        status: 'waiting',
        windowFrom: null,
        windowTo: null,
      } as ClientWaitlistEntry,
    ],
  });
  await act(async () =>
    root.render(
      createElement(WaitlistPanel, {
        api,
        t,
        locale: 'en',
        salon,
        serviceId: 'cut',
        signedIn: true,
        duration: 30,
        days: new Map([[date, { durationMinutes: 30, slots: [] }]]),
      }),
    ),
  );
  await act(async () => vi.mocked(Button).mock.lastCall![0].onPress());
  await act(async () => vi.mocked(FieldInput).mock.lastCall![0].onChangeText!('Anna'));
  await act(async () => {
    day().onPress!(null!);
  });
  expect(day().accessibilityState?.selected).toBe(false);
  const retry = vi.mocked(Button).mock.lastCall![0];
  expect(retry.label).toBe(t.retry);
  await act(async () => retry.onPress());
  expect(read).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledTimes(1);
  expect(day().accessibilityState?.selected).toBe(true);
});
