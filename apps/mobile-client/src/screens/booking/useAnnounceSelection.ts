import { useEffect } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

// Web uses the visible live regions. Native buttons can unmount on selection.
export function useAnnounceSelection(value: string) {
  useEffect(() => {
    if (Platform.OS !== 'web' && value) AccessibilityInfo.announceForAccessibility(value);
  }, [value]);
}
