import { usState } from './american';
import type { Locale, LocationCountry } from './api';

export interface NewSalonForm {
  orgName: string;
  /** Empty = the company's name. */
  locationName: string;
  addressLine: string;
  city: string;
  /** Two letters in the USA, otherwise empty. */
  state: string;
  postalCode: string;
  timezone: string;
  currency: string;
  country: string;
  company: string;
  postalCodePattern: string;
}

export type NewSalonProblem =
  'orgName' | 'locationName' | 'address' | 'city' | 'state' | 'postalCode';

export interface NewLocationBody {
  name: string;
  addressLine: string;
  city: string;
  /** Only in the USA. */
  state?: string;
  postalCode: string;
  timezone: string;
  currency: string;
  country: string;
  defaultLocale: Locale;
}

export function emptyNewSalon(market?: LocationCountry): NewSalonForm {
  return {
    orgName: '',
    locationName: '',
    addressLine: '',
    city: '',
    state: '',
    postalCode: '',
    timezone: market?.timezone ?? '',
    country: market?.country ?? '',
    company: market?.country ?? '',
    currency: market?.currency ?? '',
    postalCodePattern: market?.postalCodePattern ?? '',
  };
}

export function withCountry(form: NewSalonForm, market: LocationCountry): NewSalonForm {
  const { country, currency, timezone, postalCodePattern } = market;
  return {
    ...form,
    country,
    currency,
    timezone,
    postalCodePattern,
    state: country === form.country ? form.state : '',
  };
}

export function withTimeZone(form: NewSalonForm, timezone: string): NewSalonForm {
  return { ...form, timezone };
}

/** The state also suggests the time zone; it can still be changed. */
export function withState(form: NewSalonForm, state: string): NewSalonForm {
  return { ...form, state, timezone: usState(state)?.timeZone ?? form.timezone };
}

export function normalizePostalCode(typed: string, pattern?: string): string | null {
  const code = typed.trim();
  if (code.length < 3 || code.length > 12) return null;
  if (pattern === undefined || pattern === '') return code;
  if (typeof pattern !== 'string') return null;
  let valid: RegExp;
  try {
    valid = new RegExp(pattern);
  } catch {
    return null;
  }
  if (valid.test(code)) return code;
  const dashed = code.replace(/^(\d{2})(\d{3})$/, '$1-$2');
  return valid.test(dashed) ? dashed : null;
}

/** The two requests' bodies, checked as the server checks them; messages go in `locale`. */
export function newSalonBodies(
  form: NewSalonForm,
  locale: Locale,
):
  | { organization: { name: string; country: string }; location: NewLocationBody }
  | { problem: NewSalonProblem } {
  const orgName = form.orgName.trim();
  const locationName = form.locationName.trim() || orgName;
  const addressLine = form.addressLine.trim();
  const city = form.city.trim();
  if (!orgName || orgName.length > 120) return { problem: 'orgName' };
  if (locationName.length > 100) return { problem: 'locationName' };
  if (!addressLine || addressLine.length > 200) return { problem: 'address' };
  if (!city || city.length > 100) return { problem: 'city' };
  if (form.country === 'US' && !usState(form.state)) return { problem: 'state' };
  const postalCode = normalizePostalCode(form.postalCode, form.postalCodePattern);
  if (postalCode === null) return { problem: 'postalCode' };
  return {
    organization: { name: orgName, country: form.company },
    location: {
      name: locationName,
      addressLine,
      city,
      ...(form.country === 'US' && { state: form.state }),
      postalCode,
      country: form.country,
      timezone: form.timezone,
      currency: form.currency,
      defaultLocale: locale,
    },
  };
}

// Retain the original request across edits and navigation until its outcome is known.
export interface OrganizationAttempt {
  name: string;
  previousIds: string[];
}

export function recoveredOrganization(
  attempt: OrganizationAttempt,
  organizations: { id: string; name: string; role: string }[],
) {
  if (!Array.isArray(organizations)) return 'ambiguous';
  const unseen = new Set(attempt.previousIds);
  const added = new Map<string, (typeof organizations)[number]>();
  for (const org of organizations) {
    if (typeof org?.id !== 'string' || !org.id.trim()) return 'ambiguous';
    if (attempt.previousIds.includes(org.id)) {
      unseen.delete(org.id);
      continue;
    }
    if (
      !['owner', 'manager', 'staff'].includes(org.role) ||
      typeof org.name !== 'string' ||
      !org.name.trim()
    )
      return 'ambiguous';
    const prior = added.get(org.id);
    if (prior && (prior.role !== org.role || prior.name !== org.name)) return 'ambiguous';
    added.set(org.id, org);
  }
  const owners = [...added.values()].filter((org) => org.role === 'owner');
  const matches = owners.filter((org) => org.name === attempt.name);
  if (matches.length === 1) return matches[0];
  // A partial membership list cannot rule out a committed creation.
  return owners.length || unseen.size ? 'ambiguous' : null;
}
