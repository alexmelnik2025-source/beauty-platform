import { createElement, type ReactNode } from 'react';
import { Pressable, type ViewProps } from 'react-native';
import { describe, expect, it, vi } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import type { Notice } from '../src/notifications';
import { NoticeIcon } from '../src/screens/NoticeIcon';
import { NoticeRow } from '../src/screens/NoticeRow';

const platform = vi.hoisted(() => ({ OS: 'android' }));
vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...web,
    Platform: {
      ...web.Platform,
      get OS() {
        return platform.OS;
      },
    },
    Pressable: vi.fn(({ children }: ViewProps) => children),
  };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

describe.each(['android', 'ios'])('%s', (os) => {
  it.each(LOCALES)('keeps the button named when a sparse notice becomes read (%s)', (locale) => {
    platform.OS = os;
    const t = DICTIONARIES[locale];
    const title = t.notifications.alerts.morning;
    function button(read: boolean) {
      renderToStaticMarkup(
        createElement(NoticeRow, {
          notice: {
            id: 'n',
            organizationId: 'org',
            appointmentId: null,
            type: 'summary.morning',
            read,
            createdAt: '2026-12-28T07:00:00Z',
            data: { locationId: 'loc', date: '', time: '' },
          },
          t,
          locale,
          arrived: '',
          first: true,
          last: true,
          open: vi.fn(),
          canOpenShop: false,
          error: null,
          retry: async () => {},
          retryDisabled: false,
        }),
      );
      return vi.mocked(Pressable).mock.calls.at(-1)![0];
    }
    const unread = button(false);
    const read = button(true);
    // Clearing accessibilityValue on Android also clears the native content description.
    if (os === 'ios') {
      expect(unread.accessibilityValue).toEqual({ text: t.notifications.unread });
      expect(unread.accessibilityLabel).toBe(title);
    } else {
      expect(unread.accessibilityValue).toBeUndefined();
      expect(unread.accessibilityLabel).toBe(`${t.notifications.unread}: ${title}`);
    }
    expect(read.accessibilityLabel).toBe(title);
    expect(read.accessibilityValue).toBeUndefined();
  });
});

it('uses the unknown icon for malformed types without coercing them to keys', () => {
  const draw = (type: unknown) =>
    renderToStaticMarkup(createElement(NoticeIcon, { type: type as Notice['type'] }));
  const fallback = draw('future.event');
  expect(draw({ toString: null })).toBe(fallback);
  expect(draw(['appointment.booked'])).toBe(fallback);
  expect(draw(undefined)).toBe(fallback);
});
