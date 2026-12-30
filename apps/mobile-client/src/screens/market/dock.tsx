import {
  createContext,
  useContext,
  useLayoutEffect,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

/** Holds the bar that a form inside the scrolling list shows below that list. */
export function createDock() {
  const listeners = new Set<() => void>();
  let bar: ReactNode = null;
  return {
    show(next: ReactNode) {
      bar = next;
      listeners.forEach((notify) => notify());
    },
    snapshot: () => bar,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
type Dock = ReturnType<typeof createDock>;

/** Without a dock the bar stays where its form is. */
export const DockContext = createContext<Dock | null>(null);

export function DockArea({ dock }: { dock: Dock }) {
  return useSyncExternalStore(dock.subscribe, dock.snapshot, dock.snapshot);
}

/** The form keeps its own state, so moving the bar never resets an unanswered order. */
export function Docked({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  const dock = useContext(DockContext);
  useLayoutEffect(() => {
    if (!dock || hidden) return;
    dock.show(children);
    return () => dock.show(null);
  }, [dock, hidden, children]);
  return dock || hidden ? null : children;
}
