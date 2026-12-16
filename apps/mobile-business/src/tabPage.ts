import { createContext, useContext, useLayoutEffect } from 'react';

export const TabPageContext = createContext<{
  active: boolean;
  setNested: (nested: boolean) => void;
} | null>(null);

// The client list and shop also open outside the tab bar. In that case
// they own the screen and Back button as usual.
export function useTabPage(nested = false) {
  const page = useContext(TabPageContext);
  const active = page?.active ?? true;
  const setNested = page?.setNested;
  useLayoutEffect(() => {
    if (!active || !nested || !setNested) return;
    setNested(true);
    return () => setNested(false);
  }, [active, nested, setNested]);
  return active;
}
