import { createElement, useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { Linking, Pressable } from 'react-native';
import { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { MyWaitlistScreen } from '../src/screens/MyWaitlistScreen';
import { WaitlistSection } from '../src/screens/WaitlistSection';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Pressable: vi.fn(() => null),
  Linking: { openURL: vi.fn() },
}));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState) };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const date = '2026-12-28';
const phone = '+48500100200';
const email = 'marek@example.com';
const props = {
  api: new BusinessApi('', { get: vi.fn(), set: vi.fn() }),
  t: DICTIONARIES.ru,
  timeZone: 'Europe/Warsaw',
  salon: {
    orgId: 'org',
    orgName: 'Org',
    locationId: 'loc',
    locationName: 'Salon',
    role: 'owner' as const,
    city: 'Warsaw',
    currency: 'PLN',
  },
};
afterEach(() => vi.clearAllMocks());
for (const screen of ['specialist', 'salon']) {
  it.each([
    [phone, 'tel'],
    [email, 'mailto'],
  ] as const)(
    screen + ' opens %s only once while the system is handling the link',
    async (label, scheme) => {
      const row = {
        id: 'a',
        phone,
        email,
        date,
        firstName: 'Marek',
        name: 'Marek',
        status: 'waiting',
        createdAt: '2026-12-24T10:00:00Z',
      };
      vi.mocked(useState).mockReturnValueOnce([[row], vi.fn()]);
      renderToStaticMarkup(
        screen === 'specialist'
          ? createElement(MyWaitlistScreen, {
              ...props,
              locale: 'ru',
              staffId: 'staff',
              canBook: true,
              onBooked: vi.fn(),
              onBack: vi.fn(),
            })
          : createElement(WaitlistSection, {
              ...props,
              date,
              today: date,
              reload: 0,
              onBook: vi.fn(),
            }),
      );
      const press = vi
        .mocked(Pressable)
        .mock.calls.find(([p]) => p.accessibilityLabel === label)![0]
        .onPress as unknown as () => Promise<void>;
      let release!: () => void;
      vi.mocked(Linking.openURL).mockReturnValue(
        new Promise<void>((resolve) => {
          release = resolve;
        }),
      );
      const first = press();
      const second = press();
      release();
      await Promise.all([first, second]);
      expect(vi.mocked(Linking.openURL).mock.calls).toEqual([[`${scheme}:${label}`]]);
      await press();
      expect(Linking.openURL).toHaveBeenCalledTimes(2);
      vi.mocked(Linking.openURL).mockRejectedValueOnce(new Error('No handler'));
      await expect(press()).resolves.toBeUndefined();
      await press();
      expect(Linking.openURL).toHaveBeenCalledTimes(4);
    },
  );
}
