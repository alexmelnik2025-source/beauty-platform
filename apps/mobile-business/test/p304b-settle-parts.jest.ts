import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement, type ReactNode } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { pl as t } from '../src/locales/pl';
import { SalonDraft, settingsForm } from '../src/screens/SalonDraft';
import { WhoSettlesSection } from '../src/screens/WhoSettlesSection';
import { SettleWindow } from '../src/screens/SettleWindow';
import type { Location } from '../src/api';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  AccessibilityInfo: { sendAccessibilityEvent: jest.fn() },
  Keyboard: { dismiss: jest.fn() },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
const { renderToStaticMarkup: render } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
afterEach(() => {
  jest.restoreAllMocks();
});

it('links each settlement mode to its own explanation on the web', () => {
  const draft = new SalonDraft(settingsForm({} as Location));
  const html = render(createElement(WhoSettlesSection, { draft, t }));
  const radios = html.match(/<[^>]*role="radio"[^>]*>/g);
  expect(radios).toHaveLength(3);
  for (const [i, mode] of (['managers', 'reminder', 'required'] as const).entries()) {
    const id = radios![i]!.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(id).toBeTruthy();
    const hint = html.split('id="' + id + '"')[1]?.split('</div>')[0];
    expect(hint).toContain(t.accounting[`${mode}Hint`]);
  }
});

it('moves native screen-reader focus to the reminder heading on mount', () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const heading = {};
  jest.spyOn(React, 'useRef').mockReturnValueOnce({ current: heading });
  const effects = jest.spyOn(React, 'useEffect');
  render(
    createElement(SettleWindow, {
      t,
      locale: 'pl',
      today: '2026-12-17',
      currency: 'PLN',
      settle: {
        date: '2026-12-17',
        staffId: 'staff',
        required: false,
        missing: 1,
        missingGrosze: 8000,
      },
      onSettle: jest.fn(),
      onClose: jest.fn(),
      onSignOut: jest.fn(),
    }),
  );
  effects.mock.calls[0]![0]();
  expect(AccessibilityInfo.sendAccessibilityEvent).toHaveBeenCalledWith(heading, 'focus');
});
