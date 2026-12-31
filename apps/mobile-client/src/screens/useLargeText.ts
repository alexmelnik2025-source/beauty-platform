import { useSyncExternalStore } from 'react';

// React Native Web always reports fontScale 1. Observe one sample across
// screens so a browser text-size change also updates already mounted lists.
const listeners = new Set<() => void>();
let large = false;
let cleanup: (() => void) | undefined;

function subscribe(listener: () => void) {
  if (typeof ResizeObserver === 'undefined') return () => {};
  listeners.add(listener);
  if (!cleanup) {
    const sample = document.createElement('span');
    sample.style.cssText = 'position:fixed;visibility:hidden;font:1rem sans-serif';
    // An empty line tracks text enlargement without inserting text into the page.
    sample.appendChild(document.createElement('br'));
    document.body.appendChild(sample);
    let active = true;
    const measure = () => {
      if (!active) return;
      large = parseFloat(getComputedStyle(sample).fontSize) >= 24;
      listeners.forEach((notify) => notify());
    };
    const observer = new ResizeObserver(measure);
    observer.observe(sample);
    measure();
    cleanup = () => {
      active = false;
      observer.disconnect();
      sample.remove();
    };
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      cleanup?.();
      cleanup = undefined;
    }
  };
}

const snapshot = () => large;
export function useLargeText() {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
