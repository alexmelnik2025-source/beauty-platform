import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import type { Notice } from '../src/notifications';
import { NoticeIcon, noticeIcons } from '../src/screens/NoticeIcon';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const draw = (type: string) =>
  renderToStaticMarkup(createElement(NoticeIcon, { type: type as Notice['type'] }));

it('draws every kind, also one newer than the app, inside its 22-point box', () => {
  const unknown = draw('future.event');
  expect(unknown).toContain('rotate');
  for (const [type, { lines, rounds = [] }] of Object.entries(noticeIcons)) {
    expect(draw(type)).not.toBe(unknown);
    for (const n of lines.flat(2)) expect(n >= 1 && n <= 21).toBe(true);
    for (const [x, y, w, h] of rounds) expect(Math.max(x + w, y + h)).toBeLessThanOrEqual(21);
  }
});

it('uses the fallback icon for unknown types inherited from Object', () => {
  expect(draw('constructor')).toBe(draw('future.event'));
});
