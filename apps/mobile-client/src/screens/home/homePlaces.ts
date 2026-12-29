import type { DirectorySalon } from '../../api';

export const fallbackCity = 'Warszawa';

function plain(value: string) {
  return value.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ł', 'l');
}

// The directory has no district column. Use only address components, never a service
// or salon name returned by the same full-text search.
export function placesFor(salon: Pick<DirectorySalon, 'city' | 'addressLine'>) {
  if (typeof salon?.city !== 'string') return [];
  const addressLine = typeof salon.addressLine === 'string' ? salon.addressLine : '';
  const [town, district] = salon.city.trim().split(/\s*[,(/]\s*|\s+[-–]\s+/);
  if (!town?.trim()) return [];
  const places = [town.trim()];
  const components = [district, ...addressLine.split(/[,()]/)];
  for (const part of components) {
    const name = part
      ?.replace(/\)$/, '')
      .trim()
      .replace(/^dzielnica[: ]+/i, '');
    if (!name || plain(name) === plain(town)) continue;
    if (
      /^[\p{L} -]+$/u.test(name) &&
      (part === district ||
        /^dzielnica[: ]/i.test(part!.trim()) ||
        (plain(town) === 'warszawa' && warsaw.has(plain(name))) ||
        (addressLine.includes(',') &&
          !/^(ulica|aleja|aleje|plac|ul|al) /i.test(name) &&
          !/^(polska|poland)$/i.test(name)))
    ) {
      places.push(town.trim() + ', ' + name);
    }
  }
  return places;
}

const warsaw = new Set(
  'Bemowo|Białołęka|Bielany|Mokotów|Ochota|Praga-Południe|Praga-Północ|Rembertów|Śródmieście|Targówek|Ursus|Ursynów|Wawer|Wesoła|Wilanów|Włochy|Wola|Żoliborz'
    .split('|')
    .map(plain),
);

export function matchingPlaces(
  items: Pick<DirectorySalon, 'city' | 'addressLine'>[],
  query: string,
) {
  const term = plain(query);
  return [...new Set(items.flatMap(placesFor).filter((name) => plain(name).includes(term)))];
}

export function recentPlaces(previous: string[], selected: string) {
  return [selected, ...previous.filter((name) => name !== selected)].slice(0, 2);
}
