import { reverseGeocodeAsync } from 'expo-location';
import type { Place } from '../../location';

export async function homeDistrict(place: Place) {
  const [address] = await reverseGeocodeAsync(place);
  return address?.district || address?.city || null;
}
