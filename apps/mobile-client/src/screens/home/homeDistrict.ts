import type { Place } from '../../location';

// The web Geolocation API provides coordinates only.
export async function homeDistrict(_place: Place): Promise<string | null> {
  return null;
}
