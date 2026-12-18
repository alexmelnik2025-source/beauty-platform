import { expect, test } from '@jest/globals';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { salonChoiceDetails, salonChoiceName } from '../src/screens/salonChoiceDetails';

test.each(LOCALES)(
  'a blank location uses the company once and keeps the localized role (%s)',
  (locale) => {
    const role = DICTIONARIES[locale].salons.role.staff;
    const salon = { locationName: '  ', orgName: '  Studio  ', city: '  Łódź ' };
    expect(salonChoiceName(salon)).toBe('Studio');
    expect(salonChoiceDetails(salon, role)).toBe('Łódź · ' + role);
    const branch = { ...salon, locationName: '  Centrum ' };
    expect(salonChoiceName(branch)).toBe('Centrum');
    expect(salonChoiceDetails(branch, role)).toBe('Studio · Łódź · ' + role);
    expect(salonChoiceDetails({ ...salon, orgName: '', city: ' ' }, role)).toBe(role);
  },
);
