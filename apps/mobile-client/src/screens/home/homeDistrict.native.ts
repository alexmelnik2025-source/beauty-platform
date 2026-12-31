import { reverseGeocodeAsync } from 'expo-location';
import type { Place } from '../../location';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { hasPlaceName } from './homePlaces';

export async function homeDistrict(place: Place | null) {
  if (!place) return null;
  try {
    for (const address of await withNetworkTimeout(reverseGeocodeAsync(place))) {
      const city = hasPlaceName(address?.city) ? address.city.trim() : '';
      const district = hasPlaceName(address?.district) ? address.district.trim() : '';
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
