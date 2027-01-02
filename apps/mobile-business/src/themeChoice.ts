import { createContext, useContext } from 'react';
import type { ThemeName } from './palette';

/**
 * What the person chose and how to change it. The choice is made on the "Look" screen, where no
 * other screen is mounted, so memoised rows elsewhere are always built in the new colours.
 */
export const ThemeContext = createContext<{
  theme: ThemeName;
  choose: (theme: ThemeName) => void;
  /** The phone did not keep the choice. */
  unsaved?: boolean;
}>({ theme: 'Classic', choose: () => undefined });
export const useTheme = () => useContext(ThemeContext);
