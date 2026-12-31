import { Children, createElement as h, isValidElement } from 'react';
import { StyleSheet, Text, type TextProps } from 'react-native';
import { expect, it, vi } from 'vitest';
import { CalendarColumnHeader } from '../src/CalendarColumnHeader';

vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  Platform: { OS: 'android' },
}));
vi.mock('../src/ui', () => ({ colors: {}, Pressable: 'Pressable' }));

const name = 'Aleksandra-Maria Wiśniewska-Kowalczyk';
const hours = '08:00–12:00, 14:00–18:00';

function header(expanded: boolean) {
  const fontScale = 2;
  const result = CalendarColumnHeader({
    'aria-expanded': expanded,
    accessibilityLabel: name + ' · ' + hours,
    offDuty: null,
    children: [
      expanded &&
        h(
          Text,
          { key: 'avatar', style: [{ width: 26 }, { fontSize: 11 * fontScale, lineHeight: 26 }] },
          'AW',
        ),
      h(Text, { key: 'name', numberOfLines: 1, style: { fontSize: 12 * fontScale } }, name),
      expanded && h(Text, { key: 'hours', numberOfLines: 1 }, hours),
    ],
  });
  const button = Children.only(result.props.children);
  expect(button.props.accessibilityLabel).toBe(name + ' · ' + hours);
  return Children.toArray(button.props.children).map((child) => {
    if (!isValidElement<TextProps>(child)) throw new Error('Expected header text');
    return child.props;
  });
}

it('lets only the initials grow on Android while preserving the long name and split shift', () => {
  const [avatar, label, shifts] = header(true);
  expect(avatar).toMatchObject({ children: 'AW', numberOfLines: 1 });
  expect(StyleSheet.flatten(avatar?.style)).toMatchObject({
    width: 'auto',
    minWidth: 26,
    maxWidth: '100%',
    fontSize: 22,
    lineHeight: 26,
  });
  expect(label).toMatchObject({ children: name, numberOfLines: 1 });
  expect(shifts).toMatchObject({ children: hours, numberOfLines: 1 });
  expect(header(false)).toEqual([label]);
});
