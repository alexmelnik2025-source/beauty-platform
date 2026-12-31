import { createElement, type ReactNode } from 'react';
import { Pressable, type ViewProps } from 'react-native';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES, LOCALES, fill } from '../src/i18n';
import { VisitsInTheWay } from '../src/VisitsInTheWay';
import { IconLines } from '../src/IconLines';
import { phoneIcon } from '../src/phoneIcon';
import { pickupQuantity } from '../src/screens/pickupQuantity';
import { cancelRequiresOwner } from '../src/visitCancelRule';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Modal: ({ children }: ViewProps) => children,
  Pressable: vi.fn(({ children }: ViewProps) => children),
}));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each(LOCALES)('names the warning and uses only positive safe visit counts in %s', (locale) => {
  const t = DICTIONARIES[locale];
  const b = t.blocks;
  const warning = (count?: number) =>
    render(createElement(VisitsInTheWay, { t, count, onBlock: vi.fn(), onBack: vi.fn() }));
  for (const count of [undefined, 0, NaN, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    expect(warning(count)).toContain(b.visitsTextUnknown);
  }
  const html = warning(1);
  expect(html).toContain('role="alertdialog"');
  expect(html).toContain(`aria-label="${b.visitsTitle}"`);
  expect(html).toContain(fill(b.visitsText, { count: '1' }));
});

it.each(['blockAnyway', 'goBack'] as const)(
  'accepts a single decision before dismissal: %s',
  (action) => {
    vi.clearAllMocks();
    const t = DICTIONARIES.ru;
    const onBlock = vi.fn(),
      onBack = vi.fn();
    render(createElement(VisitsInTheWay, { t, onBlock, onBack }));
    const buttons = vi.mocked(Pressable).mock.calls.map(([p]) => p);
    for (const label of [t.blocks.blockAnyway, t.blocks.goBack]) {
      expect(buttons).toContainEqual(
        expect.objectContaining({ accessibilityRole: 'button', accessibilityLabel: label }),
      );
    }
    const press = buttons.find((p) => p.accessibilityLabel === t.blocks[action])!.onPress!;
    press({} as never);
    press({} as never);
    expect(onBlock).toHaveBeenCalledTimes(action === 'blockAnyway' ? 1 : 0);
    expect(onBack).toHaveBeenCalledTimes(action === 'goBack' ? 1 : 0);
  },
);

it('skips empty paths and keeps a vertical segment finite', () => {
  const lines = IconLines({
    paths: [
      [],
      [[1, 2]],
      [
        [0, 0],
        [0, 22],
      ],
    ],
    color: 'red',
  });
  expect(lines).toHaveLength(1);
  expect(lines[0]!.props.style).toMatchObject({
    width: 23,
    left: -11.5,
    transform: [{ rotate: Math.PI / 2 + 'rad' }],
  });
});
it('keeps the embedded handset at triple resolution', () => {
  const png = atob(phoneIcon.uri.split(',')[1]!);
  expect(png.slice(16, 24)).toBe('\0\0\0<\0\0\0<');
});
it('counts whole reserved units only, even after an incomplete row', () => {
  expect(pickupQuantity(undefined)).toBe(0);
  expect(
    pickupQuantity([
      null,
      {},
      { quantity: 0 },
      { quantity: 0.1 },
      { quantity: 1 },
      { quantity: 2 },
    ] as unknown as Parameters<typeof pickupQuantity>[0]),
  ).toBe(3);
});
it('protects invalid instants and includes the exact cancellation deadline', () => {
  for (const invalid of [NaN, Infinity, -Infinity]) {
    expect(cancelRequiresOwner(0, 'manager', invalid)).toBe(true);
    expect(cancelRequiresOwner(invalid, 'staff', 0)).toBe(true);
  }
  expect(cancelRequiresOwner(0, 'staff', 43199999)).toBe(false);
  expect(cancelRequiresOwner(0, 'staff', 43200000)).toBe(true);
  expect(cancelRequiresOwner(0, 'owner', 43200000)).toBe(false);
});
