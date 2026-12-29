import { reverseGeocodeAsync } from 'expo-location';
import type { Place } from '../../location';

export async function homeDistrict(place: Place | null) {
  if (!place) return null;
  try {
    for (const address of await reverseGeocodeAsync(place)) {
      const city = typeof address?.city === 'string' ? address.city.trim() : '';
      const district = typeof address?.district === 'string' ? address.district.trim() : '';
      if (city && district && city.toLowerCase() !== district.toLowerCase()) {
        return city + ', ' + district;
      }
      if (city) return city;
      if (district) return district;
    }
    return null;
  } catch {
    return null;
  }
}
