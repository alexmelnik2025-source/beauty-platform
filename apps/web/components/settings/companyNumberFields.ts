import type { Locale } from '../../lib/i18n/languages';
import {
  checkRegisterNumber,
  checkTaxNumber,
  vatPrefix,
  type NumberCheck,
} from '../../lib/companyNumbers';
import { companyNumberWords } from './companyNumberWords';

export type NumberField = {
  label: string;
  hint?: string;
  check: (text: string) => NumberCheck;
  /** What to say when the number is refused. */
  problem: string;
};

/**
 * The number fields of a company registered in this country; `polish` are the words used so far.
 * Without `registryNumber` the country has no such number.
 */
export function companyNumberFields(
  country: string,
  locale: Locale,
  polish: { nip: string; krs: string; badNip: string; badKrs: string },
): { nip: NumberField; registryNumber?: NumberField } {
  const taxCheck = (text: string) => checkTaxNumber(country, text);
  const registerCheck = (text: string) => checkRegisterNumber(country, text);
  if (country === 'PL')
    return {
      nip: { label: polish.nip, check: taxCheck, problem: polish.badNip },
      registryNumber: { label: polish.krs, check: registerCheck, problem: polish.badKrs },
    };
  const w = companyNumberWords[locale];
  if (country === 'US')
    return { nip: { label: w.ein, hint: w.einHint, check: taxCheck, problem: w.badEin } };
  return {
    nip: {
      label: w.vat,
      check: taxCheck,
      problem: w.badVat.replace('{prefix}', vatPrefix(country)),
    },
    registryNumber: { label: w.register, check: registerCheck, problem: w.badRegister },
  };
}
