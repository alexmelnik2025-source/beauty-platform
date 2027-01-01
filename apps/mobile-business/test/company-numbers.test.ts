import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { companyNumberFields } from '../src/screens/companyNumberFields';
import { companyNumberWords } from '../src/screens/companyNumberWords';

/** Owner 01.01.2027: the company numbers follow the country the company is registered in. */
describe('company numbers by country', () => {
  it.each(LOCALES)('Poland keeps its words and rules: %s', (locale) => {
    const w = DICTIONARIES[locale].settings.legal;
    const { nip, registryNumber } = companyNumberFields('PL', locale, w);
    expect([nip.label, nip.problem, nip.hint]).toEqual([w.nip, w.badNip, undefined]);
    expect([registryNumber!.label, registryNumber!.problem]).toEqual([w.krs, w.badKrs]);
    expect(nip.check('525-000-00 00')).toEqual({ value: '5250000000' });
    expect(nip.check('')).toHaveProperty('problem');
    expect(registryNumber!.check('')).toEqual({ value: null });
  });

  it.each(LOCALES)('an EU company has a VAT and a register number, both optional: %s', (locale) => {
    const w = DICTIONARIES[locale].settings.legal;
    const { nip, registryNumber } = companyNumberFields('GR', locale, w);
    expect(nip.problem).toContain('EL');
    expect(nip.problem).not.toContain('{');
    expect(nip.label).not.toContain('NIP');
    expect(nip.check('')).toEqual({ value: null });
    expect(nip.check('123.456.789')).toEqual({ value: 'EL123456789' });
    expect(registryNumber!.check('HRB 1')).toEqual({ value: 'HRB 1' });
  });

  it.each(LOCALES)('a company in the USA has only the EIN: %s', (locale) => {
    const w = DICTIONARIES[locale].settings.legal;
    const fields = companyNumberFields('US', locale, w);
    expect(fields.registryNumber).toBeUndefined();
    expect(fields.nip.label).toContain('EIN');
    expect(fields.nip.hint).toBe(companyNumberWords[locale].einHint);
    expect(fields.nip.check('123456789')).toEqual({ value: '12-3456789' });
    expect(fields.nip.check('123-45-6789')).toEqual({ problem: 'ssn' });
  });

  it('the app, the website and the server share one set of rules and words', () => {
    const read = (path: string) => readFileSync(join(__dirname, '../..', path), 'utf8');
    const rules = read('api/src/common/company-numbers.ts');
    expect(read('mobile-business/src/companyNumbers.ts')).toBe(rules);
    expect(read('web/lib/companyNumbers.ts')).toBe(rules);
    const web = read('web/components/settings/companyNumberWords.ts');
    for (const locale of LOCALES) expect(web).toContain(companyNumberWords[locale].einHint);
  });
});
