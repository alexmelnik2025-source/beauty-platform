import { useMemo, useState, type ReactNode } from 'react';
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
  const index = tabs.findIndex(({ id }) => id === selected);
  return (
    <PagerSurface
      key={tabs.map(({ id }) => id).join('-')}
      index={index}
      enabled={enabled && !nested}
      reduced={reduced}
      onSelect={(i) => {
        const tab = tabs[i];
        if (tab && tab.id !== selected) onSelect(tab.id);
      }}
    >
      {tabs.map(({ id, label }, i) => {
        const active = selected === id;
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
