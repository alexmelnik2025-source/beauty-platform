import type { FoundPlace, SalonAddress } from './placeQueries';

/** Only phones turn an address into a place by themselves; a browser keeps the typed one. */
export const findsPlaces = false;

export async function placeByAddress(_address: SalonAddress): Promise<FoundPlace> {
  return null;
}
