import { act, createElement as h, useLayoutEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ClientApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { PhotoThumbnail, StaffPortfolio } from '../src/SalonPhotos';
import { SalonTabs } from '../src/screens/SalonTabs';
import { SalonTierRow } from '../src/screens/SalonTierRow';
import type { Tab } from '../src/screens/salonSections';

type Props = {
  children?: ReactNode;
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityLiveRegion?: string;
  nativeID?: string;
  role?: string;
  'aria-selected'?: boolean;
  'aria-describedby'?: string;
  numberOfLines?: number;
  disabled?: boolean;
  style?: object[];
  onPress?: () => void;
  onError?: () => void;
  onRequestClose?: () => void;
  onLayout?: (e: { nativeEvent: { layout: { width: number } } }) => void;
};
const mounted = new Map<Props, string>();
function host(name: string, renderChildren = true) {
  return function Host(props: Props) {
    useLayoutEffect(() => {
      mounted.set(props, name);
      return () => {
        mounted.delete(props);
      };
    }, [props]);
    return renderChildren ? props.children : null;
  };
}
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  View: host('View'),
  Modal: host('Modal'),
  ScrollView: host('ScrollView'),
  Text: host('Text', false),
  Image: host('Image', false),
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: host('Pressable'),
  Button: host('Button', false),
}));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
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
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

function nodes(name: string) {
  return [...mounted.keys()].filter((props) => mounted.get(props) === name);
}
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));

const work = { id: 'one', url: '/one', caption: ' ', serviceName: '  ' };
function showPhotos(portfolio: (typeof work)[]) {
  act(() =>
    root.render(h(StaffPortfolio, { staff: { displayName: 'Ola', portfolio }, t: t.salon })),
  );
}
function press(control: Props) {
  act(() => control.onPress!());
}

it('opens a single uncaptioned work after an empty portfolio and closes via system back', () => {
  showPhotos([]);
  expect(mounted.size).toBe(0);
  showPhotos([work]);
  const tile = nodes('Pressable')[0]!;
  expect(tile.accessibilityLabel).toBe('Ola, 1/1');
  act(() => {
    tile.onPress!();
    tile.onPress!();
  });
  expect(nodes('Modal')).toHaveLength(1);
  expect(nodes('Image').filter((p) => p.accessibilityLabel)).toMatchObject([
    { accessibilityLabel: 'Ola' },
  ]);
  expect(nodes('Text')).toContainEqual(
    expect.objectContaining({ accessibilityLiveRegion: 'polite', children: '1/1' }),
  );
  expect(nodes('Button').map((p) => p.label)).toEqual([t.salon.closePhoto]);
  act(() => nodes('Modal')[0]!.onRequestClose!());
  expect(nodes('Modal')).toHaveLength(0);
  expect(nodes('Image')).toHaveLength(1);
});

it('keeps the second work readable when the first load fails late', () => {
  showPhotos([
    work,
    { ...work, id: 'two', url: '/two', caption: '  Fale ', serviceName: 'Stylizacja' },
  ]);
  press(nodes('Pressable')[0]!);
  const first = nodes('Image').find((p) => p.accessibilityLabel === 'Ola')!;
  const previous = () => nodes('Button').find((p) => p.a11yLabel === t.salon.previousPhoto)!;
  const next = () => nodes('Button').find((p) => p.a11yLabel === t.salon.nextPhoto)!;
  expect(previous().disabled).toBe(true);
  press(next());
  act(() => first.onError!());
  expect(nodes('Image').some((p) => p.accessibilityLabel === 'Fale')).toBe(true);
  expect(nodes('Text').map((p) => p.children)).not.toContain(t.salon.photoUnavailable);
  expect(nodes('Text').find((p) => p.accessibilityLiveRegion === 'polite')?.children).toBe(
    'Fale · Stylizacja · 2/2',
  );
  expect(next().disabled).toBe(true);
  press(previous());
  expect(nodes('Image').some((p) => p.accessibilityLabel === 'Ola')).toBe(true);
});

it('announces a failed salon image and clears the error for its replacement', () => {
  const show = (url: string, label: string) =>
    act(() =>
      root.render(
        h(PhotoThumbnail, { size: 'salon', url, label, unavailable: t.salon.photoUnavailable }),
      ),
    );
  show('/one', 'Studio, 1/2');
  act(() => nodes('Image')[0]!.onError!());
  expect(nodes('Image')).toHaveLength(0);
  expect(nodes('Text')).toMatchObject([
    {
      children: t.salon.photoUnavailable,
      accessibilityLabel: 'Studio, 1/2, ' + t.salon.photoUnavailable,
    },
  ]);
  show('/two', 'Studio, 2/2');
  expect(nodes('Text')).toHaveLength(0);
  expect(nodes('View')).toMatchObject([{ accessibilityLabel: 'Studio, 2/2' }]);
  expect(nodes('Image')).toHaveLength(1);
});

const labels = { services: t.salon.servicesTab, team: t.salon.teamTab, about: t.salon.about };
function Sections({ api, onPress }: { api: ClientApi; onPress: () => void }) {
  const [active, setActive] = useState<Tab>('services');
  return [
    h(SalonTabs, { key: 'tabs', active, labels, onSelect: setActive, onLayout: () => {} }),
    h(SalonTierRow, { key: 'tier', api, slug: 'ola', t, locale: 'pl', large: true, onPress }),
  ];
}
const tabs = () => nodes('Pressable').filter((p) => p.role === 'tab');
const selected = () =>
  tabs()
    .filter((p) => p['aria-selected'])
    .map((p) => p.accessibilityLabel);
const row = () => nodes('Pressable').find((p) => p.role === 'button');

it.each(['success', 'offline'])(
  'keeps the selected tab during a loyalty request and after %s',
  async (outcome) => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const loyalty = vi.fn(async () => {
      await pending;
      if (outcome === 'offline') throw new TypeError('offline');
      return {
        items: [
          null,
          { enabled: true, bookingSlug: 'ola', tier: { current: { name: 'Gold' }, next: null } },
        ],
      };
    });
    const api = { loyalty } as unknown as ClientApi;
    const onPress = vi.fn();
    act(() => root.render(h(Sections, { api, onPress })));
    act(() => nodes('ScrollView')[0]!.onLayout!({ nativeEvent: { layout: { width: 288 } } }));
    expect(selected()).toEqual([labels.services]);
    expect(tabs().map((p) => p.accessibilityLabel)).toEqual(Object.values(labels));
    for (const tab of tabs())
      expect(tab.style).toContainEqual(expect.objectContaining({ width: 144 }));
    for (const text of nodes('Text')) expect(text.numberOfLines).toBeUndefined();
    press(tabs()[2]!);
    expect(selected()).toEqual([labels.about]);
    expect(row()).toBeUndefined();
    await act(async () => finish());
    expect(selected()).toEqual([labels.about]);
    expect(loyalty).toHaveBeenCalledTimes(1);
    if (outcome === 'success') {
      expect(row()).toMatchObject({
        accessibilityLabel: 'Twój poziom: Gold',
        accessibilityHint: t.bonuses.tierTop + '. ' + t.bonuses.tab,
        'aria-describedby': expect.any(String),
      });
      expect(nodes('Text').find((p) => p.nativeID === row()!['aria-describedby'])?.children).toBe(
        t.bonuses.tierTop,
      );
      press(row()!);
      expect(onPress).toHaveBeenCalledTimes(1);
    } else expect(row()).toBeUndefined();
    press(tabs()[1]!);
    expect(selected()).toEqual([labels.team]);
  },
);
