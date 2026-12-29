import type { SalonChoice } from './SalonsScreen';

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function salonChoiceName({
  locationName,
  orgName,
}: Pick<SalonChoice, 'locationName' | 'orgName'>): string {
  return cleanText(locationName) || cleanText(orgName);
}

export function salonChoiceDetails(
  { locationName, orgName, city }: Pick<SalonChoice, 'locationName' | 'orgName' | 'city'>,
  roleLabel: string | undefined,
): string {
  const company = cleanText(orgName);
  return [
    company === salonChoiceName({ locationName, orgName }) ? '' : company,
    cleanText(city),
    cleanText(roleLabel),
  ]
    .filter(Boolean)
    .join(' · ');
}
