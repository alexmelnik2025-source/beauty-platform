import { expect, it, jest } from '@jest/globals';
import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { DICTIONARIES } from '../src/i18n';
import { HomeCategories } from '../src/screens/home/HomeCategories';
import { FieldGroup, FormFeedback } from '../src/FormFeedback';

let mockLarge = false;
jest.mock('../src/screens/useLargeText', () => ({ useLargeText: () => mockLarge }));
const mockChildren = ({ children }: { children: ReactNode }) => children;
jest.mock('react-native', () => ({
  ScrollView: ({ children }: { children: ReactNode }) => h('section', null, children),
  View: ({
    children,
    'aria-describedby': id,
  }: {
    children: ReactNode;
    'aria-describedby'?: string;
  }) => h('div', { 'aria-describedby': id }, children),
  Text: (props: { children: ReactNode }) => mockChildren(props),
  StyleSheet: { create: (s: unknown) => s },
  useWindowDimensions: () => ({ width: 320, fontScale: 1 }),
}));
jest.mock('../src/screens/home/HomeIcon', () => ({ HomeIcon: () => null }));
let mockRetry: () => void;
jest.mock('../src/ui', () => ({
  colors: {},
  Pressable: ({
    accessibilityLabel,
    role,
    children,
  }: {
    accessibilityLabel: string;
    role: string;
    children: ReactNode;
  }) => h('div', { role, 'aria-label': accessibilityLabel }, children),
  ErrorText: ({ nativeID, children }: { nativeID?: string; children: ReactNode }) =>
    h('span', { id: nativeID }, children),
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => {
    mockRetry = onPress;
    return h('button', null, label);
  },
}));
it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'keeps full button names at 320px and large text in %s',
  (lang) => {
    const base = DICTIONARIES[lang];
    const label = base.specialty.barber.repeat(20);
    const t = { ...base, specialty: { ...base.specialty, barber: label } };
    for (const large of [false, true]) {
      mockLarge = large;
      const html = render(h(HomeCategories, { t, onSearch: jest.fn() }));
      expect(html.includes('<section>')).toBe(!large);
      for (const name of [t.catalog.allKinds, ...Object.values(t.specialty)])
        expect(html.replaceAll('&amp;', '&')).toContain(
          `role="button" aria-label="${name}"><div></div>${name}<`,
        );
    }
  },
);
it('omits unnamed categories while keeping named ones', () => {
  const base = DICTIONARIES.ru;
  const t = {
    ...base,
    specialty: { ...base.specialty, barber: '  ' },
    catalog: { ...base.catalog, allKinds: '' },
  };
  expect(
    render(h(HomeCategories, { t, onSearch: jest.fn() })).match(/role="button"/g),
  ).toHaveLength(6);
});
it('renders no empty alerts or unnamed retry actions', () => {
  expect(render(h(FormFeedback, { failure: null, retryLabel: '' }))).toBe('');
  expect(
    render(h(FormFeedback, { failure: { message: ' ', retry: jest.fn() }, retryLabel: ' ' })),
  ).toBe('');
  expect(render(h(FieldGroup, { error: '  ', children: 'field' }))).toBe('<div>field</div>');
});
it('links the error even when the supplied id is empty', () => {
  const html = render(h(FieldGroup, { error: 'Invalid', errorId: '', children: 'field' }));
  expect(html).toMatch(/aria-describedby="([^"]+)">field<span id="\1">! Invalid/);
});
it('blocks busy and duplicate retries and allows another attempt after completion', async () => {
  const retry = jest.fn<() => void>();
  const props = { failure: { message: 'Offline', retry }, retryLabel: 'Retry' };
  render(h(FormFeedback, { ...props, busy: true }));
  mockRetry();
  expect(retry).not.toHaveBeenCalled();
  expect(render(h(FormFeedback, props))).toContain('Offline</span><button>Retry');
  mockRetry();
  mockRetry();
  expect(retry).toHaveBeenCalledTimes(1);
  await Promise.resolve();
  mockRetry();
  expect(retry).toHaveBeenCalledTimes(2);
});
