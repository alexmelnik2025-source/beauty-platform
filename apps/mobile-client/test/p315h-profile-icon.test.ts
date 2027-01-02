import { act, createElement, isValidElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Image, Text, View, Switch } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { VisitsScreen } from '../src/screens/VisitsScreen';
import { useLargeText } from '../src/screens/useLargeText';
import { colors } from '../src/ui';

vi.mock('react-native', async () => {
  const container = ({ children }: { children: ReactNode }) => children;
  return {
    ...(await vi.importActual('react-native-web')),
    StyleSheet: { create: (styles: unknown) => styles },
    ScrollView: container,
    View: vi.fn(container),
    Text: vi.fn(() => null),
    Image: vi.fn(() => null),
    Switch: vi.fn(() => null),
  };
});
vi.mock('../src/screens/useLargeText', () => ({ useLargeText: vi.fn() }));
vi.mock('../src/screens/VisitScreen', () => ({ VisitScreen: () => null }));
vi.mock('../src/screens/MarketAddress', () => ({ MarketAddress: () => null }));
vi.mock('../src/storage', () => ({ tokenStore: { get: async () => null } }));
vi.mock('../src/ui', async (original) => ({
  ...(await original<typeof import('../src/ui')>()),
  Pressable: ({ children }: { children: ReactNode }) => children,
  Button: () => null,
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const email = 'alex@example.test';
async function profile(locale: 'pl' | 'en' | 'uk' | 'ru', name: string | null, large: boolean) {
  vi.mocked(useLargeText).mockReturnValue(large);
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const person = { id: 'profile', email, locale, receiveVisitSummary: true };
  vi.spyOn(api, 'me').mockResolvedValue(person);
  const contact = vi.spyOn(api, 'clientContact').mockResolvedValue({ email, name, phone: null });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
  try {
    await act(async () =>
      root.render(
        createElement(VisitsScreen, {
          section: 'profile',
          api,
          person,
          locale,
          t: DICTIONARIES[locale],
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
      ),
    );
    expect(contact).toHaveBeenCalled();
    return vi.mocked(Text).mock.calls.map(([props]) => props);
  } finally {
    await act(async () => root.unmount());
  }
}

it.each([null, '', '  \t '])(
  'uses the email initial without a blank name row for %j',
  async (name) => {
    const texts = await profile('en', name, false);
    expect(texts.filter((p) => p.adjustsFontSizeToFit).at(-1)?.children).toBe('A');
    expect(texts.map((p) => p.children)).toContain(email);
    expect(texts.some((p) => typeof p.children === 'string' && !p.children.trim())).toBe(false);
  },
);

it.each([
  ['pl', 'łukasz', 'Żak', 'ŁŻ', 'Ustawienia', 'Podsumowanie wizyty e-mailem', 'Zgody'],
  ['en', 'amelia', 'Brown', 'AB', 'Settings', 'Visit summary by email', 'Consent'],
  ['uk', 'єва', 'Їжак', 'ЄЇ', 'Налаштування', 'Підсумок візиту електронною поштою', 'Згоди'],
  ['ru', 'юлия', 'Яковлева', 'ЮЯ', 'Настройки', 'Итоги визита по электронной почте', 'Согласия'],
] as const)(
  'keeps the full name, two initials and wrapping settings labels in %s',
  async (locale, first, last, initials, settings, summary, consents) => {
    const name = first.repeat(40) + ' ' + last + ' ' + last;
    const texts = await profile(locale, '  ' + name + '  ', true);
    expect(texts.find((p) => p.children === name)).toMatchObject({ children: name });
    expect(texts.filter((p) => p.adjustsFontSizeToFit).at(-1)).toMatchObject({
      children: initials,
      numberOfLines: 1,
    });
    expect(texts.map((p) => p.children)).toContain(settings);
    for (const label of [summary, consents, DICTIONARIES[locale].language]) {
      expect(texts.find((p) => p.children === label)?.style).toMatchObject({
        whiteSpace: 'pre-line',
        overflowWrap: 'anywhere',
        flex: 1,
      });
    }
    expect(vi.mocked(Switch).mock.lastCall?.[0].accessibilityLabel).toBe(summary);
  },
);

it.each([false, true])('keeps all six icons decorative with large text = %s', async (large) => {
  await profile('pl', 'Anna', large);
  const wrappers = vi
    .mocked(View)
    .mock.calls.map(([p]) => p)
    .filter((p) => isValidElement(p.children) && p.children.type === Image);
  expect(wrappers).toHaveLength(6);
  for (const wrapper of wrappers) {
    expect(wrapper).toMatchObject({ 'aria-hidden': true, style: { padding: large ? 3 : 7 } });
  }
  const images = vi.mocked(Image).mock.calls.map(([p]) => p);
  for (const name of ['bonuses', 'favorites', 'language', 'download', 'summary', 'consents']) {
    expect(images).toContainEqual(
      expect.objectContaining({
        accessible: false,
        source: expect.stringMatching('/' + name + '\\.png$'),
        style: expect.objectContaining({
          width: 16,
          height: 16,
          tintColor: name === 'language' ? colors.tabActive : colors.ink,
        }),
      }),
    );
  }
});
