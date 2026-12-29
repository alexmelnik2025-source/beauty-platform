import { expect, it, vi } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { LoadingCards } from '../src/ui';

vi.mock('react-native', () => vi.importActual('react-native-web'));

it.each(LOCALES)('makes the loading label focusable by VoiceOver (%s)', (locale) => {
  const label = DICTIONARIES[locale].loading;
  // Inspect the native View props before React Native Web discards accessible.
  const cards = LoadingCards({ label });
  expect(cards.props).toMatchObject({
    accessible: true,
    accessibilityLabel: label,
    accessibilityRole: 'progressbar',
    accessibilityState: { busy: true },
  });
});
