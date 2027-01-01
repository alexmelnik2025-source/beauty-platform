import { createElement, type ReactNode } from 'react';
import type { TextProps } from 'react-native';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { badge, type Notice } from '../src/notifications';
import { NoticeIcon } from '../src/screens/NoticeIcon';
import { NoticeRow } from '../src/screens/NoticeRow';

const display = vi.hoisted(() => ({ width: 320, height: 640, scale: 1, fontScale: 1 }));
vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...web,
    useWindowDimensions: () => display,
    PixelRatio: { getFontScale: () => display.fontScale },
    // The web renderer does not apply the native font multiplier.
    Text: (props: TextProps) => {
      const { fontSize } = web.StyleSheet.flatten(props.style) ?? {};
      const { maxFontSizeMultiplier: cap, allowFontScaling } = props;
      const scale = allowFontScaling === false ? 1 : Math.min(display.fontScale, cap || Infinity);
      return createElement(web.Text, {
        ...props,
        style: [props.style, fontSize ? { fontSize: fontSize * scale } : undefined],
      });
    },
  };
});
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const t = DICTIONARIES.ru;
const future = 'future.event' as Notice['type'];

it.each([
  [0, ''],
  [1, '1'],
  [100, '99+'],
] as const)(
  'keeps one silent icon per row at double font size with %i unread',
  (unread, counter) => {
    display.fontScale = 1;
    const fallback = render(createElement(NoticeIcon, { type: future }));
    const morning = render(createElement(NoticeIcon, { type: 'summary.morning' }));
    expect(fallback).not.toBe(morning);
    for (const icon of [fallback, morning]) {
      expect(icon).toMatch(/^<div[^>]*aria-hidden="true"/);
      expect(icon).not.toContain('aria-label');
    }

    display.fontScale = 2;
    // Keep a read row beside the unread group, including when the badge disappears.
    const notices: Notice[] = Array.from({ length: unread + 1 }, (_, index) => ({
      id: String(index),
      organizationId: 'org',
      appointmentId: null,
      type: index === 0 ? future : 'summary.morning',
      read: index >= unread,
      createdAt: '2026-12-28T07:00:00Z',
      data: { locationId: 'loc', date: '', time: '' },
    }));
    expect(badge(notices.filter((n) => !n.read).length)).toBe(counter);
    const rows = render(
      notices.map((notice, index) =>
        createElement(NoticeRow, {
          key: notice.id,
          notice,
          t,
          locale: 'ru',
          arrived: '',
          first: index === 0,
          last: index === notices.length - 1,
          open: vi.fn(),
          canOpenShop: false,
          error: null,
          retry: async () => {},
          retryDisabled: false,
        }),
      ),
    );
    // Every 16-point title can grow to 32 alongside its unchanged icon.
    expect(rows.match(/font-size:32px/g) ?? []).toHaveLength(notices.length);
    expect(rows.split(fallback)).toHaveLength(2);
    expect(rows.split(morning)).toHaveLength(notices.length);
    expect(rows.match(/data-testid="unread-dot"/g) ?? []).toHaveLength(unread);
    const labels = Array.from(rows.matchAll(/aria-label="([^"]*)"/g), (match) => match[1]);
    expect(labels).toEqual(
      notices.map(({ type, read }) => {
        const title =
          type === future ? t.notifications.alerts.unknown : t.notifications.alerts.morning;
        return read ? title : `${t.notifications.unread}: ${title}`;
      }),
    );
  },
);
