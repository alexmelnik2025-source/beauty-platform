import { expect, jest, test } from '@jest/globals';
import type { ScrollViewInstance, ViewInstance } from 'react-native';
import { revealGroup } from '../src/KeyboardSafe';

jest.mock('react-native', () => ({}));

test.each<[string, number, number, number, number, number | undefined]>([
  ['already visible', 120, 280, 400, 600, undefined],
  ['wrapped error below the keyboard', 250, 420, 400, 600, 128],
  ['resized viewport above fixed actions', 250, 420, Infinity, 360, 168],
  ['input above the viewport', 10, 160, 400, 600, 62],
  ['group taller than the available space', 150, 580, 400, 600, 202],
  ['start of content', -80, 60, 400, 600, 0],
])('%s', (_label, top, bottom, keyboard, viewport, y) => {
  const scrollTo = jest.fn();
  const group = { getBoundingClientRect: () => ({ top, bottom }) } as ViewInstance;
  const scroll = {
    scrollTop: 100,
    scrollTo,
    getBoundingClientRect: () => ({ top: 40, bottom: viewport }),
  } as unknown as ScrollViewInstance;
  revealGroup(group, scroll, keyboard);
  if (y === undefined) expect(scrollTo).not.toHaveBeenCalled();
  else expect(scrollTo).toHaveBeenCalledWith({ y, animated: false });
});
