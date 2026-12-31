import { geocodeAsync, requestForegroundPermissionsAsync } from 'expo-location';
import { Platform } from 'react-native';
import { addressQueries, type FoundPlace, type SalonAddress } from './placeQueries';

export const findsPlaces = true;

/** The phone's own maps: no paid service. Null when they do not know the address. */
export async function placeByAddress(address: SalonAddress): Promise<FoundPlace> {
  const queries = addressQueries(address);
  if (!queries.length) return null;
  // Android answers only with the permission; the salon's position itself is never read.
  if (Platform.OS === 'android' && !(await requestForegroundPermissionsAsync()).granted)
    return null;
  for (const query of queries) {
    const results = await geocodeAsync(query);
    if (!Array.isArray(results)) continue;
    const found = results.find(
      (place) =>
        Number.isFinite(place?.latitude) &&
        Math.abs(place.latitude) <= 90 &&
        Number.isFinite(place.longitude) &&
        Math.abs(place.longitude) <= 180,
    );
    if (found) {
      const { latitude, longitude } = found;
      // Six digits are about 10 cm.
      return { latitude: Number(latitude.toFixed(6)), longitude: Number(longitude.toFixed(6)) };
    }
  }
  return null;
}
