import { createElement as h, type ReactNode } from 'react';
import { Pressable, View, type ViewProps } from 'react-native';
import { expect, it, vi } from 'vitest';
import { IconLines } from '../src/IconLines';
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web');
  return { ...web, View: vi.fn((props: ViewProps) => h(web.View, props)) };
});

it('keeps reversed diagonals centred and silent inside a labelled dark toolbar button', () => {
  const color = '#f4f4f2';
  const html = renderToStaticMarkup(
    h(
      Pressable,
      {
        accessibilityRole: 'button',
        accessibilityLabel: 'Назад',
        style: { width: 320, backgroundColor: '#111' },
      },
      h(IconLines, {
        color,
        paths: [
          [
            [17, 3],
            [8, 11],
            [17, 19],
          ],
          [],
          [[1, 1]],
        ],
      }),
    ),
  );
  expect(html.match(/aria-label="[^"]*"/g)).toEqual(['aria-label="Назад"']);
  expect(html.match(/role="button"/g)).toHaveLength(1);
  expect(vi.mocked(View).mock.calls).toHaveLength(2);
  for (const [index, [props]] of vi.mocked(View).mock.calls.entries()) {
    expect(props.accessible).not.toBe(true);
    expect(props.focusable).not.toBe(true);
    expect(props.children).toBeUndefined();
    const style = props.style as {
      left: number;
      top: number;
      width: number;
      height: number;
      transform: { rotate: string }[];
    };
    expect(style).toMatchObject({ position: 'absolute', backgroundColor: color });
    expect(style.left + style.width / 2).toBeCloseTo(12.5);
    expect(style.top + style.height / 2).toBeCloseTo(index === 0 ? 7 : 15);
    const angle = parseFloat(style.transform[0]!.rotate);
    expect((style.width - 1) * Math.cos(angle)).toBeCloseTo(index === 0 ? -9 : 9);
    expect((style.width - 1) * Math.sin(angle)).toBeCloseTo(8);
  }
});
