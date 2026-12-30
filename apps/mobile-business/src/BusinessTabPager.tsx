import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { PagerSurface } from './PagerSurface';
import { TabPageContext } from './tabPage';
import { useReducedMotion } from './useReducedMotion';

export type MainTab = 'calendar' | 'clients' | 'shop' | 'more';

export function BusinessTabPager({
  tabs,
  selected,
  onSelect,
  enabled,
  children,
}: {
  tabs: readonly { id: MainTab; label: string }[];
  selected: MainTab;
  onSelect: (id: MainTab) => void;
  enabled: boolean;
  children: Record<MainTab, ReactNode>;
}) {
  const reduced = useReducedMotion();
  const [nested, setNested] = useState(false);
  const activePage = useMemo(() => ({ active: true, setNested }), []);
  const inactivePage = useMemo(() => ({ active: false, setNested }), []);
  // Two native swipes can arrive before the parent commits the first selection.
  const lastSelection = useRef(selected);
  useLayoutEffect(() => {
    lastSelection.current = selected;
  }, [selected]);
  const selectedIndex = tabs.findIndex(({ id }) => id === selected);
  // Access can change while a tab is open. Keep the pager and tab bar in sync.
  const fallback = selectedIndex < 0 ? tabs[0]?.id : undefined;
  useLayoutEffect(() => {
    if (fallback) onSelect(fallback);
  }, [fallback, onSelect]);
  const index = Math.max(0, selectedIndex);
  return (
    <PagerSurface
      key={tabs.map(({ id }) => id).join('-')}
      index={index}
      enabled={enabled && !nested}
      reduced={reduced}
      onSelect={(i) => {
        const tab = tabs[i];
        if (!tab || tab.id === lastSelection.current) return;
        lastSelection.current = tab.id;
        onSelect(tab.id);
      }}
    >
      {tabs.map(({ id, label }, i) => {
        const active = index === i;
        return (
          <View
            key={id}
            collapsable={false}
            role="tabpanel"
            aria-label={label}
            accessibilityElementsHidden={!active}
            importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
            aria-hidden={!active}
            pointerEvents={active ? 'auto' : 'none'}
            style={{ flex: 1 }}
          >
            {Math.abs(index - i) <= 1 && (
              <TabPageContext.Provider value={active ? activePage : inactivePage}>
                {children[id]}
              </TabPageContext.Provider>
            )}
          </View>
        );
      })}
    </PagerSurface>
  );
}
