import { visitCopy } from '../src/locales/visitCopy';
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

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'exposes the selected visits tab to native screen readers in %s',
  (locale) => {
    for (const section of ['visits', 'profile'] as const) {
      vi.mocked(Pressable).mockClear();
      const t = DICTIONARIES[locale];
      renderToStaticMarkup(
        createElement(VisitsScreen, {
          api: new ClientApi('', { get: vi.fn(), set: vi.fn() }),
          t,
          locale,
          person: { id: 'ek', email: 'ek@example.com', locale, receiveVisitSummary: true },
          section,
          favoritesVersion: 0,
          onBook: vi.fn(),
          onLocale: vi.fn(),
          onAppearance: () => {},
          onDeleteAccount: () => {},
          onOpenSalon: vi.fn(),
          onSessionEnded: vi.fn(),
          onSignOut: vi.fn(),
          onVoucherOrder: vi.fn(),
          onBuyVoucher: vi.fn(),
        }),
      );
      const tabs = vi
        .mocked(Pressable)
        .mock.calls.map(([props]) => props)
        .filter((props) => props.accessibilityRole === 'tab');
      expect(tabs.map((tab) => [tab.accessibilityLabel, tab.accessibilityState?.selected])).toEqual(
        section === 'visits'
          ? [
              [t.visits.upcoming, true],
              [visitCopy[locale].pastTab, false],
              [visitCopy[locale].ordersTab, false],
            ]
          : [
              [t.bonuses.tab, false],
              [t.favorites.tab, false],
            ],
      );
    }
  },
);
