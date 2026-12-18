import type { SalonChoice } from './SalonsScreen';

export function salonChoiceName({
  locationName,
  orgName,
}: Pick<SalonChoice, 'locationName' | 'orgName'>): string {
  return locationName.trim() || orgName.trim();
}

export function salonChoiceDetails(
  { locationName, orgName, city }: Pick<SalonChoice, 'locationName' | 'orgName' | 'city'>,
  roleLabel: string,
): string {
  const company = orgName.trim();
  return [
    company === salonChoiceName({ locationName, orgName }) ? '' : company,
    city.trim(),
    roleLabel,
  ]
    .filter(Boolean)
    .join(' · ');
}
