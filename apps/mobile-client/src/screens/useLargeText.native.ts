import { useWindowDimensions } from 'react-native';

export function useLargeText() {
  return useWindowDimensions().fontScale >= 1.5;
}
