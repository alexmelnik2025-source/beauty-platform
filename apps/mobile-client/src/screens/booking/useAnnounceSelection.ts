import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

// Web uses the visible live regions. Native buttons can unmount on selection.
export function useAnnounceSelection(value: string) {
  const selection = value.trim();
  const previous = useRef('');
  useEffect(() => {
    if (previous.current === selection) return;
    previous.current = selection;
    if (Platform.OS !== 'web' && selection) AccessibilityInfo.announceForAccessibility(selection);
  }, [selection]);
}
