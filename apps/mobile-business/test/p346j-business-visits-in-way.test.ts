import { createElement, type ReactNode } from 'react';
import { Modal, Pressable, Text, View, type ViewProps } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { IconLines } from '../src/IconLines';
import { VisitsInTheWay } from '../src/VisitsInTheWay';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Modal: vi.fn(({ children }: ViewProps) => children),
  Pressable: vi.fn(({ children }: ViewProps) => children),
  Text: vi.fn(({ children }: ViewProps) => children),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));

const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

beforeEach(() => vi.clearAllMocks());

const t = DICTIONARIES.en;
const b = t.blocks;

it.each([0, 1, 123456])('shows the appropriate warning for %i overlapping visits', (count) => {
  render(createElement(VisitsInTheWay, { t, count, onBlock: vi.fn(), onBack: vi.fn() }));
  const messages = vi.mocked(Text).mock.calls.map(([props]) => props.children);
  const expected =
    count === 0 ? b.visitsTextUnknown : b.visitsText.replace('{count}', String(count));
  expect(messages).toContain(expected);
  expect(messages).not.toContain(
    count === 0 ? b.visitsText.replace('{count}', '0') : b.visitsTextUnknown,
  );
});

it.each([b.goBack, b.blockAnyway, 'system back'])(
  'routes %s to only the requested action',
  (action) => {
    const onBlock = vi.fn();
    const onBack = vi.fn();
    render(createElement(VisitsInTheWay, { t, count: 1, onBlock, onBack }));
    if (action === 'system back') {
      vi.mocked(Modal).mock.calls[0]![0].onRequestClose?.({} as never);
    } else {
      const button = vi
        .mocked(Pressable)
        .mock.calls.find(([props]) => props.accessibilityLabel === action);
      button?.[0].onPress?.({} as never);
    }
    expect(onBlock).toHaveBeenCalledTimes(action === b.blockAnyway ? 1 : 0);
    expect(onBack).toHaveBeenCalledTimes(action === b.blockAnyway ? 0 : 1);
  },
);

it('allows a long name to wrap in the alert heading at 320 px', () => {
  const visitsTitle = b.visitsTitle + ' Alexandra Maria Kowalska-Wiśniewska'.repeat(4);
  const html = render(
    createElement(
      View,
      { style: { width: 320 } },
      createElement(VisitsInTheWay, {
        t: { ...t, blocks: { ...b, visitsTitle } },
        count: 1,
        onBlock: vi.fn(),
        onBack: vi.fn(),
      }),
    ),
  );
  expect(html).toContain('role="alertdialog"');
  expect(html).toContain(`aria-label="${visitsTitle}"`);
  const heading = vi
    .mocked(Text)
    .mock.calls.find(([props]) => props.accessibilityRole === 'header');
  expect(heading?.[0].children).toBe(visitsTitle);
  expect(heading?.[0].numberOfLines).toBeUndefined();
});

it('centres each stroke on its endpoints without connecting separate outlines', () => {
  const color = '#365abc';
  const strokes = IconLines({
    color,
    paths: [
      [
        [2, 4],
        [5, 8],
        [5, 2],
      ],
      [
        [20, 12],
        [12, 12],
      ],
    ],
  });
  expect(strokes).toHaveLength(3);
  const expected = [
    { x: 3.5, y: 6, length: 5, angle: Math.atan2(4, 3) },
    { x: 5, y: 5, length: 6, angle: -Math.PI / 2 },
    { x: 16, y: 12, length: 8, angle: Math.PI },
  ];
  strokes.forEach(({ props }, i) => {
    const { x, y, length, angle } = expected[i]!;
    const style = props.style;
    expect(style.backgroundColor).toBe(color);
    expect(style.position).toBe('absolute');
    expect(style.width).toBe(length + 1);
    expect(style.left + style.width / 2).toBeCloseTo(x);
    expect(style.top + style.height / 2).toBeCloseTo(y);
    expect(style.transform).toEqual([{ rotate: angle + 'rad' }]);
  });
});
