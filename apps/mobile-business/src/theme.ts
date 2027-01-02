import { StyleSheet } from 'react-native';
import { getTheme } from './colors';
import type { ThemeName } from './palette';

/** StyleSheet.create for colours that change: one sheet for each theme, made on first use. */
export function themedStyles<S extends Parameters<typeof StyleSheet.create>[0]>(
  make: () => S & Parameters<typeof StyleSheet.create>[0],
): Readonly<S> {
  const made = new Map<ThemeName, Readonly<S>>();
  const sheet = () => {
    const theme = getTheme();
    let styles = made.get(theme);
    if (!styles) {
      styles = StyleSheet.create(make()) as Readonly<S>;
      made.set(theme, styles);
    }
    return styles;
  };
  const styles = {} as Readonly<S>;
  for (const key of Object.keys(sheet()) as (keyof S & string)[])
    Object.defineProperty(styles, key, { enumerable: true, get: () => sheet()[key] });
  return styles;
}
