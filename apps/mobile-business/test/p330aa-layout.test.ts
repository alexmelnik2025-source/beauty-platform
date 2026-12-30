import { Children, createElement as h, isValidElement, type ReactNode } from 'react';
import {
  StyleSheet,
  Text,
  type GestureResponderEvent,
  type PressableProps,
  type TextProps,
} from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { CalendarColumnHeader } from '../src/CalendarColumnHeader';
import { OfflineBanner } from '../src/OfflineBanner';
import { BusinessNetwork, OfflineError } from '../src/network';
import { pl } from '../src/locales/pl';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
afterEach(() => vi.unstubAllGlobals());

it('keeps wide initials on one line without losing the full spoken name and day off', () => {
  const name = 'Władysława Wysocka-Kowalewska';
  const header = CalendarColumnHeader({
    accessibilityRole: 'button',
    accessibilityLabel: name,
    offDuty: pl.day.offDuty,
    'aria-expanded': true,
    children: [
      h(Text, { key: 'avatar', style: { width: 26, lineHeight: 26 } }, 'WW'),
      h(Text, { key: 'name', numberOfLines: 1 }, name),
      h(Text, { key: 'hours', numberOfLines: 1 }, pl.day.offDuty),
    ],
  });
  const button = Children.only(header.props.children);
  const initials = Children.toArray(button.props.children)[0];
  if (!isValidElement<TextProps>(initials)) throw new Error('Missing initials');
  expect(initials.props.numberOfLines).toBe(1);
  expect(StyleSheet.flatten(initials.props.style)).toMatchObject({
    width: 'auto',
    minWidth: 26,
    height: 26,
    lineHeight: undefined,
  });
  const html = render(header);
  expect(html).toContain('aria-expanded="true"');
  expect(html).toContain(`aria-label="${name} · ${pl.day.offDuty}"`);
});

it('offers one retry and ignores a late failure after leaving the screen', async () => {
  vi.stubGlobal('__DEV__', false);
  const network = new BusinessNetwork();
  const banner = () => OfflineBanner({ notice: network.snapshot(), t: pl });
  let fail!: () => void;
  const read = vi
    .fn()
    .mockRejectedValueOnce(new Error())
    .mockImplementation(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    );
  const pending = network.send(read, true);
  await Promise.resolve();
  const button = Children.toArray(banner()?.props.children).find(
    (child) => isValidElement<PressableProps>(child) && child.props.accessibilityRole === 'button',
  );
  if (!isValidElement<PressableProps>(button)) throw new Error('Missing retry');
  const press = () => button.props.onPress?.({} as GestureResponderEvent);
  press();
  press();
  const busy = render(banner());
  expect(busy).toContain('aria-busy="true"');
  expect(busy).toContain('aria-disabled="true"');
  await Promise.resolve();
  expect(read).toHaveBeenCalledTimes(2);
  network.reset();
  fail();
  await expect(pending).rejects.toBeInstanceOf(OfflineError);
  expect(banner()).toBeNull();
});
