import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { DICTIONARIES } from '../src/i18n';
import { ServiceCard } from '../src/screens/ServiceCard';

type NodeProps = {
  children: ReactNode;
  style?: object | object[];
  numberOfLines?: number;
  allowFontScaling?: boolean;
  nativeID?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  'aria-describedby'?: string;
};

const mockButton = jest.fn((props: NodeProps) => props.children);
const mockView = jest.fn((props: NodeProps) => props.children);
const mockText = jest.fn((_props: NodeProps) => null);
jest.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: (props: NodeProps) => mockView(props),
  Text: (props: NodeProps) => mockText(props),
}));
jest.mock('../src/ui', () => ({ colors: {}, Pressable: (props: NodeProps) => mockButton(props) }));
jest.mock('../src/SalonPhotos', () => ({ PhotoThumbnail: () => null }));

const t = DICTIONARIES.pl;
const service = {
  id: 'consultation',
  name: 'Konsultacja z analizą skóry głowy i indywidualnym doborem zabiegów pielęgnacyjnych',
  categoryId: null,
  description: null,
  photoUrl: null,
  durationMinutes: 30,
  durationFromMinutes: 30,
  durationToMinutes: 60,
  priceGrosze: 8500,
  priceFromGrosze: 0,
  priceToGrosze: 8500,
  wishPhotos: false,
};
const props = { service, t, locale: 'pl', currency: 'PLN', onPress: jest.fn() } as const;

let root: ReturnType<typeof createRoot>;
function mountCard() {
  let fontSize = 16;
  let resize!: () => void;
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {}, innerWidth: 320 },
    body: { appendChild: jest.fn() },
    createElement: () => ({ style: {}, appendChild: jest.fn(), remove: jest.fn() }),
  });
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: ownerDocument.defaultView,
    document: ownerDocument,
    getComputedStyle: () => ({ fontSize: fontSize + 'px' }),
    ResizeObserver: class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      clientWidth: 320,
      ownerDocument,
    }) as unknown as Element,
  );
  act(() => root.render(createElement(ServiceCard, props)));
  return (size: number) => {
    fontSize = size;
    act(() => resize());
  };
}

afterEach(() => {
  act(() => root.unmount());
  jest.clearAllMocks();
  for (const key of [
    'IS_REACT_ACT_ENVIRONMENT',
    'window',
    'document',
    'getComputedStyle',
    'ResizeObserver',
  ])
    Reflect.deleteProperty(globalThis, key);
});

function style({ style }: NodeProps) {
  return Object.assign({}, ...[style].flat());
}

const normalize = (text: ReactNode) => String(text).replace(/\s/g, ' ');

it('reflows a mounted 320px web card at 200% without losing its zero lower price or description', () => {
  const scale = mountCard();
  const initial = mockButton.mock.lastCall![0];
  expect(style(initial).flexDirection).toBe('row');
  const id = initial['aria-describedby'];
  expect(id).toBeTruthy();

  scale(32);
  const expanded = mockButton.mock.lastCall![0];
  expect(style(expanded)).toMatchObject({ flexDirection: 'column', alignItems: 'stretch' });
  expect(style(mockView.mock.lastCall![0]).maxWidth).toBe('100%');
  const texts = mockText.mock.calls.slice(-3).map(([node]) => node);
  const details = 'od 0 zł · 30 min – 1 godz.';
  expect(texts.map((node) => normalize(node.children))).toEqual([
    service.name,
    details,
    t.salon.bookService,
  ]);
  for (const node of texts) {
    expect(node.numberOfLines).toBeUndefined();
    expect(node.allowFontScaling).not.toBe(false);
  }
  expect(style(texts[0]!).lineHeight).toBeUndefined();
  expect(expanded.accessibilityLabel).toBe(service.name);
  expect(normalize(expanded.accessibilityHint)).toBe(details);
  expect(expanded['aria-describedby']).toBe(id);
  expect(texts[1]!.nativeID).toBe(id);

  scale(16);
  expect(style(mockButton.mock.lastCall![0]).flexDirection).toBe('row');
  expect(style(mockView.mock.lastCall![0]).maxWidth).toBe('45%');
});

it('updates the visible and spoken minimum together when choosing a paid option at 200%', () => {
  const scale = mountCard();
  scale(32);
  act(() =>
    root.render(
      createElement(ServiceCard, {
        ...props,
        selected: true,
        service: { ...service, priceFromGrosze: 1250 },
      }),
    ),
  );
  const button = mockButton.mock.lastCall![0];
  expect(normalize(mockText.mock.calls.at(-2)![0].children)).toBe('od 12,50 zł · 30 min – 1 godz.');
  expect(normalize(button.accessibilityLabel)).toBe(
    service.name + ', 30 min – 1 godz., od 12,50 zł',
  );
  expect(button.accessibilityHint).toBeUndefined();
  expect(button['aria-describedby']).toBeUndefined();
  expect(style(button).flexDirection).toBe('column');
});
