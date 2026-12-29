import { createElement, isValidElement, type ReactNode } from 'react';
import { Image, Pressable, type ImageProps, type ViewProps } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { IconLines } from '../src/IconLines';
import { phoneIcon } from '../src/phoneIcon';
import { NoticeIcon } from '../src/screens/NoticeIcon';
import { VisitClientCard } from '../src/screens/VisitCards';
import { TabBarLens } from '../src/TabBarLens';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Image: vi.fn(() => null),
  Pressable: vi.fn(({ children }: ViewProps) => children),
}));

const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

beforeEach(() => vi.clearAllMocks());

const customer = {
  id: '1',
  name: 'Anna',
  phone: '+48500100200',
  email: null,
  birthdayToday: false,
};

it.each(LOCALES)('labels the call button once and keeps the handset decorative in %s', (locale) => {
  const t = DICTIONARIES[locale];
  render(createElement(VisitClientCard, { customer, t, onOpen: vi.fn() }));
  const calls = vi
    .mocked(Pressable)
    .mock.calls.filter(
      ([props]) => props.accessibilityLabel === `${t.visit.call} ${customer.phone}`,
    );
  expect(calls).toHaveLength(1);
  const [button] = calls[0]!;
  expect(button.accessibilityRole).toBe('button');
  expect(button.accessible).not.toBe(false);
  const icon = button.children;
  expect(isValidElement<ImageProps>(icon) && icon.type === Image && icon.props).toMatchObject({
    source: phoneIcon,
    accessible: false,
  });
  expect(phoneIcon.uri).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
});

it.each([
  { phone: null, onOpen: vi.fn() },
  { phone: customer.phone, onOpen: undefined },
])(
  'omits the handset and call label when contacts are restricted ($phone)',
  ({ phone, onOpen }) => {
    const t = DICTIONARIES.pl;
    render(createElement(VisitClientCard, { customer: { ...customer, phone }, t, onOpen }));
    expect(Image).not.toHaveBeenCalled();
    for (const [props] of vi.mocked(Pressable).mock.calls) {
      expect(props.accessibilityLabel).not.toContain(t.visit.call);
    }
  },
);

it('draws only decorative segments even with incomplete paths', () => {
  const segments = IconLines({
    paths: [
      [],
      [[0, 0]],
      [
        [1, 2],
        [5, 6],
        [9, 2],
      ],
    ],
    color: '#000',
  });
  expect(segments).toHaveLength(2);
  for (const { props } of segments) {
    expect(props.accessible).not.toBe(true);
    expect(props.accessibilityLabel).toBeUndefined();
    expect(props.accessibilityRole).toBeUndefined();
    expect(props.children).toBeUndefined();
  }
});

it.each(['appointment.booked', 'visits.unclosed'] as const)(
  'hides the entire %s notice drawing',
  (type) => {
    const markup = render(createElement(NoticeIcon, { type }));
    expect(markup).toMatch(/^<div[^>]*aria-hidden="true"/);
    expect(markup).toContain('rotate');
  },
);

it.each(LOCALES)(
  'keeps the calendar label on the tab outside the hidden outline in %s',
  (locale) => {
    const label = DICTIONARIES[locale].navigation.calendar;
    const markup = render(
      createElement(TabBarLens<string>, {
        tabs: [{ id: 'calendar', label }],
        selected: 'calendar',
        onSelect: vi.fn(),
      }),
    );
    expect(vi.mocked(Pressable).mock.calls[0]![0]).toMatchObject({
      accessibilityRole: 'tab',
      accessibilityLabel: label,
    });
    expect(markup).toMatch(/aria-hidden="true"[^>]*><div[^>]*rotate/);
  },
);
