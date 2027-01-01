/**
 * Phone numbers outside Poland too (launch task L5): the salon's country code is suggested from its
 * time zone, the client can pick another one, and a number typed without a code gets the chosen one.
 * The API stores E.164 (+48600100200). Same rules as apps/mobile-client/src/phone.ts.
 */
import { regionForTimeZone } from './country';

/** Country calling codes of the EU, the rest of Europe, the CIS, Albania, Turkey and the USA; Poland first. */
export const DIAL_CODES: readonly { region: string; dial: string }[] = [
  { region: 'PL', dial: '48' },
  { region: 'UA', dial: '380' },
  { region: 'BY', dial: '375' },
  { region: 'LT', dial: '370' },
  { region: 'LV', dial: '371' },
  { region: 'EE', dial: '372' },
  { region: 'DE', dial: '49' },
  { region: 'CZ', dial: '420' },
  { region: 'SK', dial: '421' },
  { region: 'AT', dial: '43' },
  { region: 'HU', dial: '36' },
  { region: 'RO', dial: '40' },
  { region: 'BG', dial: '359' },
  { region: 'GR', dial: '30' },
  { region: 'CY', dial: '357' },
  { region: 'IT', dial: '39' },
  { region: 'MT', dial: '356' },
  { region: 'ES', dial: '34' },
  { region: 'PT', dial: '351' },
  { region: 'FR', dial: '33' },
  { region: 'BE', dial: '32' },
  { region: 'NL', dial: '31' },
  { region: 'LU', dial: '352' },
  { region: 'IE', dial: '353' },
  { region: 'DK', dial: '45' },
  { region: 'SE', dial: '46' },
  { region: 'FI', dial: '358' },
  { region: 'SI', dial: '386' },
  { region: 'HR', dial: '385' },
  { region: 'GB', dial: '44' },
  { region: 'NO', dial: '47' },
  { region: 'CH', dial: '41' },
  { region: 'AL', dial: '355' },
  { region: 'TR', dial: '90' },
  { region: 'MK', dial: '389' },
  { region: 'RS', dial: '381' },
  { region: 'ME', dial: '382' },
  { region: 'BA', dial: '387' },
  { region: 'MD', dial: '373' },
  { region: 'GE', dial: '995' },
  { region: 'AM', dial: '374' },
  { region: 'AZ', dial: '994' },
  { region: 'KZ', dial: '7' },
  { region: 'KG', dial: '996' },
  { region: 'UZ', dial: '998' },
  { region: 'TJ', dial: '992' },
  { region: 'TM', dial: '993' },
  { region: 'RU', dial: '7' },
  { region: 'US', dial: '1' },
];

/** "48" for a salon in Europe/Warsaw, "90" in Europe/Istanbul; Poland when the zone is not listed. */
export function dialForTimeZone(timeZone: string): string {
  const region = regionForTimeZone(timeZone.trim());
  return DIAL_CODES.find((c) => c.region === region)?.dial ?? '48';
}

/** The country code a typed number starts with ("+380 50…" → "380"), the longest that fits. */
export function dialOf(value: string): string | null {
  const digits = value.replace(/[\s()-]/g, '').replace(/^00/, '+');
  if (!digits.startsWith('+')) return null;
  const match = DIAL_CODES.map((c) => c.dial)
    .filter((dial) => digits.startsWith(`+${dial}`))
    .sort((a, b) => b.length - a.length)[0];
  return match ?? null;
}

/** Puts another country code in front of a number, replacing the one it had. */
export function withDial(value: string, dial: string): string {
  const current = dialOf(value);
  let rest = value.replace(/^[\s()-]*(?:\+|0[\s()-]*0)?/, '');
  // dialOf ignores separators, so count actual code digits here too.
  for (let i = 0; i < (current?.length ?? 0); i++) {
    rest = rest.replace(/^[\s()-]*\d/, '');
  }
  return `+${dial} ${rest.trimStart()}`;
}

// Only infer the selected calling code for a known length. Leave ambiguous plans
// (e.g. Germany and Italy) to explicit + or 00. Covered by app-i006-phone.spec.ts.
function nationalDigits(dial: string): number | undefined {
  if (/^(45|47|356|357|370|371|373|374|382|386|389|993)$/.test(dial)) return 8;
  if (/^(31|33|34|40|41|48|351|375|380|420|421|992|994|995|996|998)$/.test(dial)) return 9;
  if (/^(1|7|30|44|90)$/.test(dial)) return 10;
}

/**
 * "600 100 200" → "+48600100200" (with the code chosen for the salon); "0048…" → "+48…";
 * "050 123 45 67" in Ukraine → "+380501234567" (the national 0 is dropped); "+…" is kept;
 * "(212) 555-0123" and "212.555.0123" in the USA → "+12125550123".
 */
export function normalizePhone(value: string, dial = '48'): string {
  // UK contacts often show the domestic trunk prefix as optional after +44.
  const compact = (dial === '1' ? value.replace(/\./g, '') : value)
    .replace(/[\s\u2010-\u2014-]/g, '')
    .replace(/^((?:\+|00)44)\(0\)/, '$1')
    .replace(/[()]/g, '');
  // An international calling code cannot start with zero.
  if (/^(?:\+|00)0/.test(compact)) return '';
  if (compact.startsWith('+')) return compact;
  if (compact.startsWith('00')) return `+${compact.slice(2)}`;
  if (!/^\d{6,14}$/.test(compact)) return compact;
  // Match I005: do not turn a partial Polish number into a valid international one.
  if (dial === '48' && !/^(?:48)?[1-9]\d{8}$/.test(compact)) return compact;
  // The same for a US number: ten digits, the area code does not start with 0 or 1.
  if (dial === '1' && !/^1?[2-9]\d{9}$/.test(compact)) return compact;
  // A local number can also start with the dial (e.g. 48 123 45 67 in Poland).
  if (compact.startsWith(dial) && compact.length - dial.length === nationalDigits(dial)) {
    return `+${compact}`;
  }
  // The national 0 is dropped (Ukraine, Turkey, the UK…), except in Italy where it is part of the number.
  return `+${dial}${dial === '39' ? compact : compact.replace(/^0/, '')}`;
}

/** "Polska +48" in the reader's language. */
export function dialLabel(region: string, dial: string, localeTag: string): string {
  const name = new Intl.DisplayNames([localeTag], { type: 'region' }).of(region) ?? region;
  return `${name} +${dial}`;
}

/** A phone to read: "+1 212-555-0123" for a US number; others as they are stored. */
export function formatPhone(phone: string): string {
  return phone.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '+1 $1-$2-$3');
}
