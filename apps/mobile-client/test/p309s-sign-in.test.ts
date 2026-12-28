import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Text } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { SignInForm } from '../src/screens/SignInScreen';
import { Button } from '../src/ui';

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
  Text: vi.fn(() => null),
  TextInput: () => null,
  View: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/LanguageRow', () => ({ LanguageRow: () => null }));
vi.mock('../src/screens/RecentSalons', () => ({ RecentSalons: () => null }));
vi.mock('../src/ui', () => ({
  Button: vi.fn(() => null),
  Heading: () => null,
  colors: {},
}));

const t = DICTIONARIES.pl;
const button = (label: string) =>
  vi.mocked(Button).mock.calls.findLast(([p]) => p.label === label)![0];
const timer = () => vi.mocked(Text).mock.calls.findLast(([p]) => p.role === 'timer')?.[0].children;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function send(codeExpiresAt: string) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-28T12:00:00Z'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1 as const,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as HTMLElement,
  );
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, 'requestCode').mockResolvedValue({ codeExpiresAt });
  await act(async () =>
    root.render(
      createElement(SignInForm, {
        api,
        t,
        locale: 'pl',
        initialEmail: 'client@example.test',
        onSignedIn: vi.fn(),
      }),
    ),
  );
  await act(async () => button(t.signIn.sendCode).onPress());
  return root;
}

it('allows resend without a misleading countdown when the expiry lacks a time zone', async () => {
  const root = await send('2026-12-28T12:05:00');
  try {
    expect.soft(timer()).toBeUndefined();
    expect(button(t.signIn.resend).disabled).toBe(false);
  } finally {
    await act(async () => root.unmount());
  }
});

it('waits for the indicated instant when the expiry has an offset', async () => {
  const root = await send('2026-12-28T13:00:05+01:00');
  try {
    expect(timer()).toBe('0:05');
    expect(button(t.signIn.resend).disabled).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(timer()).toBe('0:00');
    expect(button(t.signIn.resend).disabled).toBe(false);
  } finally {
    await act(async () => root.unmount());
  }
});
