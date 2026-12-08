import type { SalonChoice } from './SalonsScreen';

export function salonChoiceDetails(
  { locationName, orgName, city }: Pick<SalonChoice, 'locationName' | 'orgName' | 'city'>,
  roleLabel: string,
): string {
  const company = orgName.trim();
  return [company === locationName.trim() ? '' : company, city.trim(), roleLabel]
    .filter(Boolean)
    .join(' · ');
}
