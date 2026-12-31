import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import type { ClientTab } from './TabBar';
import { pl } from './locales/pl';
import { PagerSurface } from './PagerSurface';

const tabs = ['home', 'market', 'visits', 'profile'] as const;

const defaultLabels = { ...pl.navigation, visits: pl.appTitle, profile: pl.visits.profile };

function tabLabel(tab: ClientTab, label: string | undefined) {
  return typeof label === 'string' && label.trim() ? label : defaultLabels[tab];
}

export function ClientTabPager({
  selected,
  labels,
  onSelect,
  swipeEnabled,
  children,
}: {
  selected: ClientTab;
  labels: Record<ClientTab, string>;
  onSelect: (tab: ClientTab) => void;
  swipeEnabled: boolean;
  children: Record<ClientTab, ReactNode>;
}) {
  // Two quick gestures can finish before the parent commits the first choice.
  const lastSelection = useRef(selected);
  useLayoutEffect(() => {
    lastSelection.current = selected;
  }, [selected]);
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    let pending = true;
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      pending = false;
      setReduced(value !== false);
    });
    void AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => true)
      .then((value) => {
        if (pending) setReduced(value !== false);
      });
    return () => {
      pending = false;
      sub?.remove();
    };
  }, []);

  return (
    <PagerSurface
      index={tabs.indexOf(selected)}
      enabled={swipeEnabled}
      reduced={reduced}
      onSelect={(index) => {
        const tab = tabs[index];
        if (tab === undefined || tab === lastSelection.current) return;
        lastSelection.current = tab;
        onSelect(tab);
      }}
    >
      {tabs.map((tab) => (
        <View
          key={tab}
          collapsable={false}
          role="tabpanel"
          aria-label={tabLabel(tab, labels[tab])}
          accessibilityElementsHidden={tab !== selected}
          importantForAccessibility={tab === selected ? 'auto' : 'no-hide-descendants'}
          aria-hidden={tab !== selected}
          pointerEvents={tab === selected ? 'auto' : 'none'}
          style={{ flex: 1 }}
        >
          {children[tab]}
        </View>
      ))}
    </PagerSurface>
  );
}
