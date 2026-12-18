import { Image, Platform } from 'react-native';
import arrow from './location-arrow.png';

export function LocationArrow({ color }: { color: string }) {
  if (Platform.OS === 'web') {
    return (
      <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill={color}>
        <path d="M0 5 12 0 7 12 5.5 6.5Z" />
      </svg>
    );
  }
  // Native Image uses a 4x raster of the same path.
  return (
    <Image
      aria-hidden
      accessible={false}
      source={arrow}
      style={{ width: 12, height: 12, tintColor: color }}
    />
  );
}
