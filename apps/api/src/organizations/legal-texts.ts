import { addressText } from '../common/usa';
import type { Location, Organization } from '../generated/prisma/client';
import { BOOKING_TERMS_TEMPLATE_PL, PRIVACY_POLICY_TEMPLATE_PL } from './legal-templates';

/**
 * Owner 01.01.2027: a Polish salon does not have to write its booking terms and privacy policy.
 * While its own text is empty, clients read the platform's text with the salon's current details
 * and rules, so a changed deadline changes the text too. A text the salon wrote is never touched.
 */

type Company = Pick<Organization, 'name' | 'nip' | 'address' | 'registryNumber' | 'country'>;
type Salon = Pick<
  Location,
  | 'name'
  | 'slug'
  | 'country'
  | 'addressLine'
  | 'postalCode'
  | 'state'
  | 'city'
  | 'phone'
  | 'email'
  | 'clientCancelDeadlineMinutes'
  | 'bookingTerms'
  | 'privacyPolicy'
>;

/** Placeholders like {NIP} that are still in a text, each once, in order. */
export function placeholdersIn(text: string): string[] {
  return [...new Set([...text.matchAll(/\{([A-Z_]+)\}/g)].map((m) => `{${m[1]}}`))];
}

function fillPlaceholders(text: string, values: Record<string, string | null>): string {
  return text.replace(/\{([A-Z_]+)\}/g, (match, key: string) => values[key] ?? match);
}

const plural = new Intl.PluralRules('pl');
const UNITS = {
  day: { one: 'dzień', few: 'dni', many: 'dni' },
  hour: { one: 'godzinę', few: 'godziny', many: 'godzin' },
  minute: { one: 'minutę', few: 'minuty', many: 'minut' },
} as const;

/** "najpóźniej 2 godziny przed wizytą"; 0 = until the visit starts. */
export function changeDeadlinePl(minutes: number): string {
  if (minutes <= 0) return 'do rozpoczęcia wizyty';
  const [unit, size] =
    minutes % 1440 === 0
      ? (['day', 1440] as const)
      : minutes % 60 === 0
        ? (['hour', 60] as const)
        : (['minute', 1] as const);
  const n = minutes / size;
  const form = plural.select(n) as 'one' | 'few' | 'many';
  return `najpóźniej ${n} ${UNITS[unit][form]} przed wizytą`;
}

export function baseLegalTexts(company: Company, salon: Salon, webUrl: string) {
  const contact = [
    salon.phone && `telefon ${salon.phone}`,
    salon.email && `e-mail ${salon.email}`,
  ].filter(Boolean);
  // Clients read this: only Polish numbers belong here, never the EIN of an American company.
  const nip = company.nip && /^\d{10}$/.test(company.nip) ? company.nip : null;
  const krs = company.country === 'PL' || nip ? company.registryNumber : null;
  const values: Record<string, string | null> = {
    NAZWA_SALONU: salon.name,
    ADRES_SALONU: addressText(salon),
    NAZWA_FIRMY: company.name,
    ADRES_FIRMY: company.address,
    NIP: nip,
    REJESTR: krs ? `, KRS ${krs}` : '',
    KONTAKT: contact.length ? contact.join(', ') : null,
    TERMIN_ZMIANY: changeDeadlinePl(salon.clientCancelDeadlineMinutes),
    LINK_POLITYKA: `${webUrl}/pl/b/${salon.slug}/privacy`,
  };
  const bookingTerms = fillPlaceholders(BOOKING_TERMS_TEMPLATE_PL, values);
  const privacyPolicy = fillPlaceholders(PRIVACY_POLICY_TEMPLATE_PL, values);
  return {
    bookingTerms,
    privacyPolicy,
    // Read from the templates: a name with braces is the salon's text, not a gap.
    missing: placeholdersIn(`${BOOKING_TERMS_TEMPLATE_PL}\n${PRIVACY_POLICY_TEMPLATE_PL}`).filter(
      (key) => values[key.slice(1, -1)] == null,
    ),
  };
}

/** What clients read: the salon's own text, else the complete base text (Poland only), else null. */
export function effectiveLegalTexts(company: Company, salon: Salon, webUrl: string) {
  const own = { bookingTerms: salon.bookingTerms, privacyPolicy: salon.privacyPolicy };
  if ((own.bookingTerms && own.privacyPolicy) || salon.country !== 'PL') return own;
  const base = baseLegalTexts(company, salon, webUrl);
  if (base.missing.length > 0) return own;
  return {
    bookingTerms: own.bookingTerms || base.bookingTerms,
    privacyPolicy: own.privacyPolicy || base.privacyPolicy,
  };
}
