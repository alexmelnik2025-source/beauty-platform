import { useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { View } from 'react-native';
import type { SalonChoice } from './SalonsScreen';

// The day screen mounts the drawer and summary as siblings. While the summary is open,
// its footer displays the existing drawer controls, using the same report and write lock.
type Footer = { date: string; display: (controls: ReactNode) => void };
const footers = new WeakMap<SalonChoice, Footer>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function notify() {
  listeners.forEach((listener) => listener());
}
export function TillSummaryFooter({ salon, date }: { salon: SalonChoice; date: string }) {
  const [controls, display] = useState<ReactNode>(null);
  useLayoutEffect(() => {
    if (salon.role === 'staff') return;
    const footer = { date, display };
    footers.set(salon, footer);
    notify();
    return () => {
      if (footers.get(salon) !== footer) return;
      footers.delete(salon);
      notify();
    };
  }, [salon, date]);
  return salon.role !== 'staff' && controls ? (
    <View style={{ width: '100%', minWidth: 0 }}>{controls}</View>
  ) : null;
}

export function useTillSummaryFooter(salon: SalonChoice, date: string) {
  const current = useSyncExternalStore(
    subscribe,
    () => footers.get(salon),
    () => undefined,
  );
  return current?.date === date ? current : undefined;
}

export function TillCountPlacement({ footer, children }: { footer?: Footer; children: ReactNode }) {
  useLayoutEffect(() => {
    if (!footer) return;
    footer.display(children);
    return () => footer.display(null);
  }, [footer, children]);
  return footer ? null : <>{children}</>;
}
