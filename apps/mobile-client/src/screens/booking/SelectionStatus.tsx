import { useEffect } from 'react';
import { AccessibilityInfo, Platform, Text } from 'react-native';

// Keep the live region mounted when the selected button disappears.
export function SelectionStatus({ value }: { value: string }) {
  useEffect(() => {
    if (Platform.OS !== 'web' && value) AccessibilityInfo.announceForAccessibility(value);
  }, [value]);
  if (Platform.OS !== 'web') return null;
  return (
    <Text
      aria-live="polite"
      testID="booking-selection"
      aria-atomic
      style={{ position: 'absolute', width: 1, height: 1, left: -10000, overflow: 'hidden' }}
    >
      {value}
    </Text>
  );
}
