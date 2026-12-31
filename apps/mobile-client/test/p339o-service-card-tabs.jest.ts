import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useImperativeHandle, type ReactNode, type Ref } from 'react';
import { createRoot } from 'react-dom/client';
import { useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { DICTIONARIES } from '../src/i18n';
import { ServiceCard } from '../src/screens/ServiceCard';
import { SalonTabs } from '../src/screens/SalonTabs';
import type { Tab } from '../src/screens/salonSections';

type Layout = (event: LayoutChangeEvent) => void;
type Button = {
  children: ReactNode;
  accessibilityLabel: string;
  onPress: () => void;
  'aria-selected'?: boolean;
  style: object[];
};
type Label = { children: string; numberOfLines?: number; onLayout?: Layout; nativeID?: string };
const mockButtons = jest.fn((props: Button) => props.children);
const mockText = jest.fn((_props: Label) => null);
const mockScrollTo = jest.fn();
let mockLayout: Layout;
function MockScroll({
  ref,
  children,
  onLayout,
}: {
  ref: Ref<unknown>;
  children: ReactNode;
  onLayout: Layout;
}) {
  useImperativeHandle(ref, () => ({ scrollTo: mockScrollTo }));
  mockLayout = onLayout;
  return children;
}
jest.mock('react-native', () => ({
  useWindowDimensions: jest.fn(),
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  Text: (props: Label) => mockText(props),
  ScrollView: (props: Parameters<typeof MockScroll>[0]) => createElement(MockScroll, props),
}));
jest.mock('../src/ui', () => ({ colors: {}, Pressable: (props: Button) => mockButtons(props) }));
jest.mock('../src/screens/useLargeText', () =>
  jest.requireActual('../src/screens/useLargeText.native'),
);

let root: ReturnType<typeof createRoot>;
function dimensions(fontScale: number) {
  jest
    .mocked(useWindowDimensions)
    .mockReturnValue({ width: 320, height: 640, scale: 2, fontScale });
}
beforeEach(() => {
  jest.clearAllMocks();
  dimensions(1);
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
afterEach(() => {
  act(() => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const button = () => mockButtons.mock.calls.at(-1)![0];
jest.mock('../src/SalonPhotos', () => ({ PhotoThumbnail: () => null }));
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
const card = { service, currency: 'PLN', locale: 'pl', t: DICTIONARIES.pl } as const;

it('skips unchanged rows with fresh booking callbacks and keeps single-tap protection', () => {
  const first = jest.fn();
  const next = jest.fn();
  const render = (onPress: () => void) =>
    act(() => root.render(createElement(ServiceCard, { ...card, onPress })));
  render(first);
  const press = button().onPress;
  render(next);
  jest.spyOn(performance, 'now').mockReturnValue(100);
  press();
  button().onPress();
  expect(mockButtons).toHaveBeenCalledTimes(1);
  expect(first).not.toHaveBeenCalled();
  expect(next).toHaveBeenCalledTimes(1);
  dimensions(2);
  act(() =>
    root.render(
      createElement(ServiceCard, {
        ...card,
        locale: 'uk',
        t: DICTIONARIES.uk,
        currency: 'EUR',
        selected: true,
        service: { ...service, name: 'Test' },
        onPress: next,
      }),
    ),
  );
  expect(button().accessibilityLabel).toContain('Test');
  expect(mockText.mock.calls.at(-1)![0].children).toBe(DICTIONARIES.uk.salon.bookService);
  expect(Object.assign({}, ...button().style).flexDirection).toBe('column');
});
function layout(handler: Layout, width: number) {
  act(() => handler({ nativeEvent: { layout: { width } } } as LayoutChangeEvent));
}
function renderTabs(active: Tab, t = DICTIONARIES.pl, onSelect = jest.fn()) {
  const labels = {
    services: t.salon.servicesTab,
    team: t.salon.teamTab,
    reviews: t.salonReviews.title,
    about: t.salon.about,
  };
  act(() =>
    root.render(createElement(SalonTabs, { active, labels, onSelect, onLayout: jest.fn() })),
  );
  return labels;
}
it('fits shorter translations again and keeps both ends reachable across zoom changes', () => {
  const select = jest.fn();
  renderTabs('about', DICTIONARIES.ru, select);
  layout(mockLayout, 288);
  layout(mockText.mock.calls.at(-1)![0].onLayout!, 110);
  renderTabs('about', DICTIONARIES.en, select);
  layout(mockText.mock.calls.at(-1)![0].onLayout!, 45);
  expect(Object.assign({}, ...button().style).minWidth).toBe(72);
  expect(mockScrollTo).toHaveBeenLastCalledWith({ x: 0, animated: false });
  dimensions(2);
  const labels = renderTabs('about', DICTIONARIES.uk, select);
  expect(mockScrollTo).toHaveBeenLastCalledWith({ x: 288, animated: false });
  expect(button()).toMatchObject({ accessibilityLabel: labels.about, 'aria-selected': true });
  expect(mockText.mock.calls.at(-1)![0].numberOfLines).toBeUndefined();
  dimensions(1);
  const pl = renderTabs('services', DICTIONARIES.pl, select);
  expect(mockScrollTo).toHaveBeenLastCalledWith({ x: 0, animated: false });
  const first = mockButtons.mock.calls.at(-4)![0];
  expect(first).toMatchObject({ accessibilityLabel: pl.services, 'aria-selected': true });
  expect(select).not.toHaveBeenCalled();
  first.onPress();
  expect(select).toHaveBeenCalledWith('services');
});
