import { useEffect, useEffectEvent } from 'react';

/**
 * Reads the list again when the person comes back to this page: a salon saved in another tab, or
 * bonuses spent at the visit while "Moje wizyty" stayed open on the phone.
 */
export function useOnReturn(load: () => Promise<void>): void {
  const again = useEffectEvent(load);
  useEffect(() => {
    let pending = false;
    // Coming back to a tab fires both events; one request is enough.
    const back = () => {
      if (pending || document.hidden) return;
      pending = true;
      void again().finally(() => {
        pending = false;
      });
    };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => {
      window.removeEventListener('focus', back);
      document.removeEventListener('visibilitychange', back);
    };
  }, []);
}
