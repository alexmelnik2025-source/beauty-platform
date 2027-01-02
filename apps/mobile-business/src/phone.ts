import { US_TIME_ZONES } from './american';
import { salonZoneOf } from './country';

/**
 * Phone numbers outside Poland too (launch task L5): the salon's country code is suggested from
 * its time zone and a number typed without a code gets it.
 */

/** Country calling code by the salon's time zone (EU, the rest of Europe, the CIS, Albania, Turkey). */
const DIAL_BY_TIME_ZONE: Record<string, string> = {
  'Europe/Warsaw': '48',
  'Europe/Kiev': '380',
  'Europe/Minsk': '375',
  'Europe/Vilnius': '370',
  'Europe/Riga': '371',
  'Europe/Tallinn': '372',
  'Europe/Berlin': '49',
  'Europe/Prague': '420',
  'Europe/Bratislava': '421',
  'Europe/Vienna': '43',
  'Europe/Budapest': '36',
  'Europe/Bucharest': '40',
  'Europe/Sofia': '359',
  'Europe/Athens': '30',
  'Asia/Nicosia': '357',
  'Europe/Rome': '39',
  'Europe/Malta': '356',
  'Europe/Madrid': '34',
  'Europe/Lisbon': '351',
  'Europe/Paris': '33',
  'Europe/Brussels': '32',
  'Europe/Amsterdam': '31',
  'Europe/Luxembourg': '352',
  'Europe/Dublin': '353',
  'Europe/Copenhagen': '45',
  'Europe/Stockholm': '46',
  'Europe/Helsinki': '358',
  'Europe/Ljubljana': '386',
  'Europe/Zagreb': '385',
  'Europe/London': '44',
  'Europe/Oslo': '47',
  'Europe/Zurich': '41',
  'Europe/Tirane': '355',
  'Europe/Istanbul': '90',
  'Europe/Skopje': '389',
  'Europe/Belgrade': '381',
  'Europe/Podgorica': '382',
  'Europe/Sarajevo': '387',
  'Europe/Chisinau': '373',
  'Asia/Tbilisi': '995',
  'Asia/Yerevan': '374',
  'Asia/Baku': '994',
  'Asia/Almaty': '7',
  'Asia/Qostanay': '7',
  'Asia/Aqtobe': '7',
  'Asia/Bishkek': '996',
  'Asia/Tashkent': '998',
  'Asia/Samarkand': '998',
  'Asia/Dushanbe': '992',
  'Asia/Ashgabat': '993',
  'Europe/Moscow': '7',
  ...Object.fromEntries(US_TIME_ZONES.map((timeZone) => [timeZone, '1'])),
};

/** "48" for a salon in Europe/Warsaw, "90" in Europe/Istanbul; Poland when the zone is not listed. */
export function dialForTimeZone(timeZone: string): string {
  return DIAL_BY_TIME_ZONE[salonZoneOf(timeZone)] ?? '48';
}

// Only infer the selected calling code for a known length. Leave ambiguous plans
// (e.g. Germany and Italy) to explicit + or 00. Covered by app-i006-phone.spec.ts.
function nationalDigits(dial: string): number | undefined {
  if (/^(45|47|356|357|370|371|373|374|382|386|389|993)$/.test(dial)) return 8;
  if (/^(31|33|34|40|41|48|351|375|380|420|421|992|994|995|996|998)$/.test(dial)) return 9;
  if (/^(1|7|30|44|90)$/.test(dial)) return 10;
}

/**
 * "600 100 200" → "+48600100200" (with the salon's code); "0048…" → "+48…";
 * "050 123 45 67" in Ukraine → "+380501234567" (the national 0 is dropped); "+…" is kept.
 */
export function normalizePhone(value: string, dial = '48'): string {
  // UK contacts often show the domestic trunk prefix as optional after +44.
  // "212.555.0123" is common in the USA.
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
  // The same for the USA: an area code and seven digits, the 1 in front is optional.
  if (dial === '1' && !/^1?[2-9]\d{9}$/.test(compact)) return compact;
  // A local number can also start with the dial (e.g. 48 123 45 67 in Poland).
  if (compact.startsWith(dial) && compact.length - dial.length === nationalDigits(dial)) {
    return `+${compact}`;
  }
  // The national 0 is dropped (Ukraine, Turkey, the UK…), except in Italy where it is part of the number.
  return `+${dial}${dial === '39' ? compact : compact.replace(/^0/, '')}`;
}

/** "+12125550123" → "+1 212-555-0123"; every other number is shown as saved. */
export function usPhone(phone: string): string {
  return phone.replace(/^\+1([2-9]\d{2})(\d{3})(\d{4})$/, '+1 $1-$2-$3');
}

/** "+48600100200" → "+48 600 100 200"; American numbers as above; a number of another shape is shown as saved. */
export function displayPhone(phone: string): string {
  return /^\+48\d{9}$/.test(phone)
    ? phone.replace(/^(\+48)(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4')
    : usPhone(phone);
}
