export type SalonAddress = {
  addressLine: string;
  city: string;
  postalCode: string;
  country?: string | null;
};
export type FoundPlace = { latitude: number; longitude: number } | null;

/**
 * What to ask the phone, best first. "57/U1" and "10 lok. 5" confuse maps, so the house without
 * the flat comes second. Never the city alone: that pin would lead clients to the wrong place.
 */
export function addressQueries({ addressLine, city, postalCode, country }: SalonAddress): string[] {
  const street = addressLine.trim();
  if (!street || !city.trim()) return [];
  const house = street
    .replace(/(\d+\p{L}?)[\s,]+(lok|m|apt|кв|оф)\.?\s*\p{L}?\d.*$/iu, '$1')
    .replace(/(\d+\p{L}?)\s*\/\s*[\p{L}\d]+$/u, '$1');
  const rest = [`${postalCode.trim()} ${city.trim()}`.trim(), country?.trim()].filter(Boolean);
  return [...new Set([street, house])].map((line) => [line, ...rest].join(', '));
}
