import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PressableProps } from 'react-native';
import { pl } from '../src/locales/pl';
import { SalonAction } from '../src/screens/SalonAction';
import { SalonTabs } from '../src/screens/SalonTabs';
import { ServiceCard } from '../src/screens/ServiceCard';

const mockControls: (Omit<PressableProps, 'onPress'> & {
  onPress: () => void;
  'aria-describedby'?: string;
  'aria-pressed'?: boolean;
})[] = [];
jest.mock('../src/ui', () => ({
  colors: {},
  Pressable: (props: (typeof mockControls)[number] & { children: ReactNode }) => {
    mockControls.push(props);
    return props.children;
  },
}));
jest.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: 'div',
  Text: ({ children, nativeID }: { children: ReactNode; nativeID?: string }) =>
    createElement('span', { id: nativeID }, children),
  ScrollView: ({ role, children }: { role: string; children: ReactNode }) =>
    createElement('div', { role }, children),
}));
jest.mock('../src/SalonPhotos', () => ({ PhotoThumbnail: () => null }));

beforeEach(() => {
  mockControls.length = 0;
});
afterEach(() => {
  jest.restoreAllMocks();
});

it('SalonTabs exposes the active tab and sends the matching key for each label', () => {
  const labels = { services: 'Usługi', team: 'Zespół', reviews: 'Opinie', about: 'O nas' };
  const onSelect = jest.fn();
  const html = renderToStaticMarkup(
    createElement(SalonTabs, { active: 'reviews', labels, onSelect, onLayout: jest.fn() }),
  );
  expect(html).toContain('role="tablist"');
  expect(mockControls).toHaveLength(4);
  for (const [index, [key, label]] of Object.entries(labels).entries()) {
    const tab = mockControls[index]!;
    expect(html).toContain(`<span>${label}</span>`);
    expect(tab).toMatchObject({
      role: 'tab',
      accessibilityLabel: label,
      'aria-selected': key === 'reviews',
    });
    tab.onPress();
    expect(onSelect).toHaveBeenNthCalledWith(index + 1, key);
  }
  expect(onSelect).toHaveBeenCalledTimes(4);
});

it.each([false, true])('SalonAction exposes the shop label, hint and expanded=%s', (expanded) => {
  const onPress = jest.fn();
  const html = renderToStaticMarkup(
    createElement(SalonAction, {
      icon: 'bag',
      title: 'Sklep',
      hint: 'Zobacz produkty',
      label: 'Sklep salonu',
      expanded,
      onPress,
    }),
  );
  expect(html).toContain('>Sklep<');
  expect(html).toContain('>Zobacz produkty<');
  const button = mockControls[0]!;
  expect(button).toMatchObject({
    role: 'button',
    accessibilityLabel: 'Sklep salonu',
    accessibilityHint: 'Zobacz produkty',
    'aria-expanded': expanded,
  });
  button.onPress();
  button.onPress();
  expect(onPress).toHaveBeenCalledTimes(2);
});

it('SalonAction uses the title by default and ignores repeat shares for 300 ms', () => {
  const onPress = jest.fn();
  renderToStaticMarkup(
    createElement(SalonAction, {
      icon: 'share',
      title: 'Udostępnij',
      hint: 'Wyślij link',
      onPress,
    }),
  );
  const button = mockControls[0]!;
  expect(button.accessibilityLabel).toBe('Udostępnij');
  const now = jest.spyOn(performance, 'now').mockReturnValue(1000);
  button.onPress();
  expect(onPress).toHaveBeenCalledTimes(1);
  now.mockReturnValue(1299);
  button.onPress();
  expect(onPress).toHaveBeenCalledTimes(1);
  now.mockReturnValue(1300);
  button.onPress();
  expect(onPress).toHaveBeenCalledTimes(2);
});

const service = {
  id: 'cut',
  categoryId: null,
  name: 'Strzyżenie',
  description: null,
  photoUrl: null,
  durationMinutes: 75,
  durationFromMinutes: 75,
  durationToMinutes: 75,
  priceGrosze: 9950,
  priceFromGrosze: 9950,
  priceToGrosze: 9950,
  wishPhotos: false,
};
const card = { service, currency: 'PLN', locale: 'pl', t: pl } as const;

it('ServiceCard links the fixed price and duration to the booking button', () => {
  const onPress = jest.fn();
  const html = renderToStaticMarkup(createElement(ServiceCard, { ...card, onPress })).replace(
    /\s/g,
    ' ',
  );
  expect(html).toContain('>Strzyżenie<');
  expect(html).toContain('>Zapisz<');
  const button = mockControls[0]!;
  expect(button).toMatchObject({ accessibilityRole: 'button', accessibilityLabel: 'Strzyżenie' });
  const details = 'od 99,50 zł · 1 godz. 15 min';
  expect(button.accessibilityHint?.replace(/\s/g, ' ')).toBe(details);
  expect(html).toContain(`id="${button['aria-describedby']}">${details}</span>`);
  expect(button.accessibilityState).toBeUndefined();
  expect(button['aria-pressed']).toBeUndefined();
  button.onPress();
  expect(onPress).toHaveBeenCalledTimes(1);
});

it.each([false, true])('ServiceCard announces the lower price and selection=%s', (selected) => {
  const onPress = jest.fn();
  const html = renderToStaticMarkup(
    createElement(ServiceCard, {
      ...card,
      service: { ...service, priceToGrosze: 15000 },
      selected,
      onPress,
    }),
  );
  expect(html.replace(/\s/g, ' ')).toContain('>od 99,50 zł · 1 godz. 15 min<');
  const button = mockControls[0]!;
  expect(button).toMatchObject({
    accessibilityRole: 'button',
    accessibilityState: { selected },
    'aria-pressed': selected,
  });
  expect(button.accessibilityLabel?.replace(/\s/g, ' ')).toBe(
    'Strzyżenie, 1 godz. 15 min, od 99,50 zł',
  );
  expect(button.accessibilityHint).toBeUndefined();
  expect(button['aria-describedby']).toBeUndefined();
  button.onPress();
  expect(onPress).toHaveBeenCalledTimes(1);
});

it('links each salon action to its own visible hint on the web', () => {
  const hints = [pl.salon.shopHint, pl.salon.voucherHint, pl.salon.shareHint];
  const html = renderToStaticMarkup(
    createElement(
      'div',
      null,
      ...(['bag', 'gift', 'share'] as const).map((icon, index) =>
        createElement(SalonAction, {
          key: icon,
          icon,
          title: icon,
          hint: hints[index]!,
          onPress: jest.fn(),
        }),
      ),
    ),
  );
  expect(mockControls).toHaveLength(3);
  mockControls.forEach((button, index) => {
    expect(html).toContain(`id="${button['aria-describedby']}">${hints[index]}</span>`);
  });
});

it.each<[number, number, string]>([
  [45, 45, '45 min'],
  [45, 90, '45 min – 1 godz. 30 min'],
])('uses specialist times %i to %i in both service lists', (from, to, expected) => {
  for (const selected of [undefined, false]) {
    const html = renderToStaticMarkup(
      createElement(ServiceCard, {
        ...card,
        selected,
        onPress: jest.fn(),
        service: { ...service, durationFromMinutes: from, durationToMinutes: to },
      }),
    );
    expect(html).toContain(` · ${expected}</span>`);
    const button = mockControls.at(-1)!;
    expect(selected === undefined ? button.accessibilityHint : button.accessibilityLabel).toContain(
      expected,
    );
  }
});
