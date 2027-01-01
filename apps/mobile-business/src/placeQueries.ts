import { cityLine, type WithState } from './american';
export type SalonAddress = {
  addressLine: string;
  city: string;
  postalCode: string;
  country?: string | null;
} & WithState;
export type FoundPlace = { latitude: number; longitude: number } | null;

function addressPart(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * What to ask the phone, best first. "57/U1" and "10 lok. 5" confuse maps, so the house without
 * the flat comes second. Never the city alone: that pin would lead clients to the wrong place.
 */
export function addressQueries(address: SalonAddress | null | undefined): string[] {
  if (!address) return [];
  const { addressLine, city, postalCode, country, state } = address;
  const street = addressPart(addressLine);
  const locality = addressPart(city);
  if (street.toLowerCase() === locality.toLowerCase()) return [];
  if (!/[\p{L}\p{N}]/u.test(street) || !/[\p{L}\p{N}]/u.test(locality)) return [];
  const house = street
    .replace(/(\d+\p{L}?)[\s,]+(lok|m|apt|кв|оф)\.?\s*\p{L}?\d.*$/iu, '$1')
    .replace(/(\d+\p{L}?)\s*\/\s*[\p{L}\d]+$/u, '$1');
  const rest = [
    cityLine({ city: locality, postalCode: addressPart(postalCode), state }).trim(),
    addressPart(country),
  ].filter(Boolean);
  return [...new Set([street, house])].map((line) => [line, ...rest].join(', '));
}
