/**
 * The numbers of a company by the country it is registered in (owner 01.01.2027). `nip` keeps the
 * tax number of any country and `registryNumber` the register number, so old app versions go on
 * working. Same rules as companyNumbers.ts of the salon app and the website.
 * Only the shape is checked; nobody is asked whether the number exists.
 */
export type NumberProblem = 'nip' | 'krs' | 'vat' | 'register' | 'ein' | 'ssn';
export type NumberCheck = { value: string | null } | { problem: NumberProblem };

/** Greece writes EL in its VAT numbers. */
export const vatPrefix = (country: string) => (country === 'GR' ? 'EL' : country);

const PREFIXES = new Set(
  'AT BE BG CY CZ DE DK EE EL ES FI FR GB GR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK XI CH'.split(
    ' ',
  ),
);

export function checkTaxNumber(country: string, text: string): NumberCheck {
  if (country === 'PL') {
    const nip = text.replace(/[\s-]/g, '');
    return /^\d{10}$/.test(nip) ? { value: nip } : { problem: 'nip' };
  }
  if (!text.trim()) return { value: null };
  if (country === 'US') {
    const typed = text.trim().replace(/[\u2010-\u2015\u2212]/g, '-');
    // A Social Security number must never be kept as the number of a company.
    if (/^\d{3}[\s-]+\d{2}[\s-]+\d{4}$/.test(typed)) return { problem: 'ssn' };
    const parts = /^(\d{2})[\s-]*(\d{7})$/.exec(typed);
    return parts ? { value: `${parts[1]}-${parts[2]}` } : { problem: 'ein' };
  }
  const own = vatPrefix(country);
  const vat = text.replace(/[\s.\u2010-\u2015\u2212-]/g, '').toUpperCase();
  const written = vat.slice(0, 2);
  const rest = written === own || written === country ? vat.slice(2) : vat;
  if (rest === vat && PREFIXES.has(written)) return { problem: 'vat' };
  return /^[A-Z0-9]{2,12}$/.test(rest) ? { value: own + rest } : { problem: 'vat' };
}

export function checkRegisterNumber(country: string, text: string): NumberCheck {
  if (country === 'PL') {
    const krs = text.replace(/[\s-]/g, '');
    return /^(\d{10})?$/.test(krs) ? { value: krs || null } : { problem: 'krs' };
  }
  const number = text.trim();
  // The USA has no such number that a salon would know.
  if (!number || country === 'US') return { value: null };
  return number.length <= 30 ? { value: number } : { problem: 'register' };
}
