import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ComponentProps, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { LayoutChangeEvent } from 'react-native';
import type { ClientApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { SalonAction } from '../src/screens/SalonAction';
import { SalonTabs } from '../src/screens/SalonTabs';
import { SalonTierRow } from '../src/screens/SalonTierRow';
import { ServiceCard } from '../src/screens/ServiceCard';
import { visibleTab } from '../src/screens/salonSections';
import { TierBadge } from '../src/TierBadge';

type Button = {
  accessibilityHint?: string;
  'aria-selected'?: boolean;
  children: ReactNode;
  onPress: () => void;
  style: object[];
  accessibilityLabel: string;
  'aria-describedby'?: string;
};
type Label = { children: string; nativeID?: string; numberOfLines?: number };
const mockButton = jest.fn((props: Button) => props.children);
const mockText = jest.fn((_props: Label) => null);
let mockLayout: (event: LayoutChangeEvent) => void;
jest.mock('../src/ui', () => ({ colors: {}, Pressable: (props: Button) => mockButton(props) }));
jest.mock('../src/SalonPhotos', () => ({ PhotoThumbnail: () => null }));
jest.mock('../src/screens/useLargeText', () =>
  jest.requireActual('../src/screens/useLargeText.native'),
);
jest.mock('react-native', () => ({
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  ScrollView: ({ children, onLayout }: { children: ReactNode; onLayout: typeof mockLayout }) => {
    mockLayout = onLayout;
    return children;
  },
  Text: (props: Label) => mockText(props),
}));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  jest.clearAllMocks();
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

const button = () => mockButton.mock.calls.at(-1)![0];
const name = 'Bardzo długa nazwa '.repeat(6).trim();
const onPress = jest.fn();
const props = { t, locale: 'pl', onPress } as const;

it.each<[Record<string, number>, string | undefined]>([
  [{ durationMinutes: 45 }, '45 min'],
  [{ priceGrosze: 0 }, 'od 0 zł'],
  [{ priceFromGrosze: -1, durationFromMinutes: 0 }, undefined],
  [{}, undefined],
])('announces only available details for %j at 200%%', (fields, detail) => {
  const service = { id: 'a', name, ...fields } as ComponentProps<typeof ServiceCard>['service'];
  act(() => root.render(h(ServiceCard, { ...props, service, currency: 'PLN' })));
  expect(button()).toMatchObject({ accessibilityRole: 'button', accessibilityLabel: name });
  expect(button().style).toContainEqual({ flexDirection: 'column', alignItems: 'stretch' });
  const texts = mockText.mock.calls.map(([p]) => p);
  expect(texts.map((p) => p.children.replace(/\s/g, ' '))).toEqual(
    detail ? [name, detail, t.salon.bookService] : [name, t.salon.bookService],
  );
  expect(texts.every((p) => p.numberOfLines === undefined)).toBe(true);
  const hint = button().accessibilityHint;
  expect(hint?.replace(/\s/g, ' ')).toBe(detail);
  expect(button()['aria-describedby']).toBe(detail ? texts[1]!.nativeID : undefined);
  const clock = jest.spyOn(performance, 'now').mockReturnValue(0);
  button().onPress();
  button().onPress();
  expect(onPress).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(400);
  button().onPress();
  expect(onPress).toHaveBeenCalledTimes(2);
});

it('selects the last measured section at the end even with empty sections', () => {
  expect(visibleTab(100, true, () => undefined)).toBe('services');
  const active = visibleTab(100, true, (tab) => (tab === 'reviews' ? 180 : undefined));
  const labels = {
    services: t.salon.servicesTab,
    team: t.salon.teamTab,
    reviews: t.salonReviews.title,
    about: t.salon.about,
  };
  act(() =>
    root.render(h(SalonTabs, { active, labels, onSelect: jest.fn(), onLayout: jest.fn() })),
  );
  act(() => mockLayout({ nativeEvent: { layout: { width: 288 } } } as LayoutChangeEvent));
  const buttons = mockButton.mock.calls.slice(-4).map(([p]) => p);
  expect(buttons.filter((p) => p['aria-selected'])).toEqual([
    expect.objectContaining({ role: 'tab', accessibilityLabel: labels.reviews }),
  ]);
  expect(buttons[2]!.style).toContainEqual(expect.objectContaining({ width: 144 }));
});

it('links the wrapped gift hint and keeps the expanded state accessible', () => {
  act(() =>
    root.render(
      h(SalonAction, {
        icon: 'gift',
        title: name,
        hint: t.salon.shopHint,
        expanded: true,
        onPress,
      }),
    ),
  );
  expect(button()).toMatchObject({
    role: 'button',
    accessibilityLabel: name,
    'aria-expanded': true,
    'aria-describedby': expect.any(String),
  });
  expect(mockText).toHaveBeenCalledWith(
    expect.objectContaining({ children: t.salon.shopHint, nativeID: button()['aria-describedby'] }),
  );
  button().onPress();
  expect(onPress).toHaveBeenCalledTimes(1);
});

const current = { name };
const card = { enabled: true, bookingSlug: 'a', tier: { current, next: null } };
async function showRow(loyalty: () => Promise<unknown>, slug = 'a') {
  const api = { loyalty } as ClientApi;
  await act(async () => root.render(h(SalonTierRow, { ...props, large: true, api, slug })));
}
it.each([{ current }, { current, next: { name: 'Gold', missing: 3 } }])(
  'does not infer a top tier or spending target from %j',
  async (tier) => {
    await showRow(async () => ({ items: [{ ...card, tier }] }));
    expect(mockButton).not.toHaveBeenCalled();
  },
);
it('does not mark an unknown next tier as the highest tier', () => {
  const tier = { current } as ComponentProps<typeof TierBadge>['tier'];
  act(() => root.render(h(TierBadge, { t, tier })));
  expect(mockText).not.toHaveBeenCalled();
});
it.each([
  ['visits', 'Do poziomu „Gold” brakuje wizyt: 3'],
  ['spend', 'Do poziomu „Gold” brakuje: 0,03 zł'],
])('preserves the correct unit for %s', async (basis, detail) => {
  const tier = { current, basis, next: { name: 'Gold', missing: 3 } };
  await showRow(async () => ({ items: [{ ...card, tier }] }));
  expect(button().accessibilityHint?.replace(/\s/g, ' ')).toBe(detail + '. ' + t.bonuses.tab);
});

it('ignores a late response after leaving, then recovers from failure on reopening', async () => {
  let resolve!: (value: unknown) => void;
  const late = new Promise((done) => {
    resolve = done;
  });
  await showRow(() => late);
  await showRow(async () => ({ items: [] }), 'b');
  await showRow(async () => Promise.reject(new Error('offline')));
  await act(async () => resolve({ items: [card] }));
  expect(mockButton).not.toHaveBeenCalled();
  await showRow(async () => ({ items: [null, card] }));
  expect(button()).toMatchObject({
    accessibilityLabel: 'Twój poziom: ' + name,
    accessibilityHint: t.bonuses.tierTop + '. ' + t.bonuses.tab,
  });
  expect(mockText.mock.calls.map(([p]) => p.children)).toEqual([
    'Twój poziom: ' + name,
    t.bonuses.tierTop,
    '›',
  ]);
  button().onPress();
  button().onPress();
  expect(onPress).toHaveBeenCalledTimes(1);
});
