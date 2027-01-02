import * as SecureStore from 'expo-secure-store';
import { Appearance, Platform } from 'react-native';
import { isTheme, type ThemeName } from './palette';
import { colors, setTheme } from './theme';

/** The theme belongs to this phone; the server does not know it. */
export const THEME_KEY = 'beauty.client.theme';

/** Read at once, before the first picture: a dark app must not flash white. */
function savedTheme(): ThemeName {
  try {
    const value =
      Platform.OS === 'web'
        ? globalThis.localStorage?.getItem(THEME_KEY)
        : SecureStore.getItem(THEME_KEY);
    return isTheme(value) ? value : 'Classic';
  } catch {
    return 'Classic';
  }
}

/** What the app does not draw itself: keyboard, system dialogs, the page behind the web preview. */
let darkSystem = false;
function paintSystem() {
  const { dark, background } = colors;
  if (Platform.OS === 'web') {
    if (typeof document === 'undefined') return;
    document.documentElement.style.colorScheme = dark ? 'dark' : '';
    document.body.style.backgroundColor = dark ? background : '';
  } else if (dark !== darkSystem) {
    Appearance.setColorScheme(dark ? 'dark' : 'light');
  }
  darkSystem = dark;
}

function show(theme: ThemeName) {
  setTheme(theme);
  try {
    paintSystem();
  } catch {
    // The keyboard stays light; the app itself is already in its theme.
  }
  return theme;
}

/** The first value of App's state. */
export const startTheme = () => show(savedTheme());

/** Shows the theme and remembers it on this phone. */
export function chooseTheme(theme: ThemeName) {
  show(theme);
  try {
    if (Platform.OS === 'web') globalThis.localStorage?.setItem(THEME_KEY, theme);
    else SecureStore.setItem(THEME_KEY, theme);
  } catch {
    // Without storage the choice lasts until the app is closed.
  }
  return theme;
}
