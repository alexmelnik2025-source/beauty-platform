import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { VisitsScreen } from '../src/screens/VisitsScreen';
import { Pressable } from '../src/ui';

vi.mock('../src/storage', () => ({ tokenStore: { get: vi.fn() } }));
vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/screens/VisitScreen', () => ({ VisitScreen: () => null }));
vi.mock('../src/ui', async (importOriginal) => {
  const ui = await importOriginal<typeof import('../src/ui')>();
  return { ...ui, Pressable: vi.fn(ui.Pressable) };
});

const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('starts only one sign-out even when two presses reach the button before a re-render', async () => {
  let finish!: () => void;
  const onSignOut = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
  const t = DICTIONARIES.en;
  renderToStaticMarkup(
    createElement(VisitsScreen, {
      section: 'profile',
      api: new ClientApi('', { get: vi.fn(), set: vi.fn() }),
      t,
      locale: 'en',
      person: {
        id: 'client',
        email: 'client@example.com',
        locale: 'en',
        receiveVisitSummary: true,
      },
      onSignOut,
      onAppearance: () => {},
      onDeleteAccount: () => {},
      onSessionEnded: vi.fn(),
      onLocale: vi.fn(),
      onBook: vi.fn(),
      onOpenSalon: vi.fn(),
      onVoucherOrder: vi.fn(),
      onBuyVoucher: vi.fn(),
      favoritesVersion: 0,
    }),
  );
  const signOut = vi
    .mocked(Pressable)
    .mock.calls.find(
      ([props]) =>
        props.accessibilityRole === 'button' && props.accessibilityLabel === t.visits.signOut,
    );
  expect(signOut).toBeDefined();
  const onPress = signOut![0].onPress as () => Promise<void>;

  const first = onPress();
  onPress();
  expect(onSignOut).toHaveBeenCalledTimes(1);
  finish();
  await first;
});
