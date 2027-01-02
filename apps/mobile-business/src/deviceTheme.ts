import { Appearance, Platform } from 'react-native';

let asked = false;

/** The phone's own pieces (keyboard, alerts, pickers) follow a dark theme. Light stays as it was. */
export function applyDeviceTheme(dark: boolean) {
  if (Platform.OS === 'web' || (!dark && !asked)) return;
  asked = true;
  Appearance.setColorScheme(dark ? 'dark' : 'light');
}
