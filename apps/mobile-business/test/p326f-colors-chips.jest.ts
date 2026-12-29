import { expect, it, jest } from '@jest/globals';
import type { ComponentProps, ReactElement } from 'react';
import { StyleSheet, type TextProps, type ViewProps } from 'react-native';
import { colors } from '../src/colors';
import { chipStyles } from '../src/screens/chipStyles';
import { FilterChip } from '../src/screens/ClientFiltersSheet';

jest.mock('react-native', () => jest.requireActual('react-native-web'));

function luminance(hex: string) {
  expect(hex).toMatch(/^#[a-f\d]{6}$/i);
  function channel(offset: number) {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

type Chip = ReactElement<{ style: ViewProps['style']; children: ReactElement<TextProps> }>;

it.each([false, true])('filter chip keeps AA text contrast when checked=%s', (checked) => {
  const { type: render } = FilterChip as unknown as {
    type: (props: ComponentProps<typeof FilterChip>) => Chip;
  };
  const { props } = render({ label: 'VIP', checked, onPress: jest.fn() });
  const background = StyleSheet.flatten(props.style)?.backgroundColor;
  const text = StyleSheet.flatten(props.children.props.style)?.color;
  expect(background).toBe(checked ? colors.ink : colors.card);
  const a = luminance(String(text));
  const b = luminance(String(background));
  expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(4.5);
});

it('leaves unknown palette keys unset and chip colours to the screen', () => {
  expect(Reflect.get(colors, 'unknownColor')).toBeUndefined();
  expect(chipStyles.label).not.toHaveProperty('color');
  for (const style of [chipStyles.button, chipStyles.selectedButton]) {
    expect(style).not.toHaveProperty('backgroundColor');
  }
});
