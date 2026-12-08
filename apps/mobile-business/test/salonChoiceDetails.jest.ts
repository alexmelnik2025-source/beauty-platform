import { expect, test } from '@jest/globals';
import { salonChoiceDetails } from '../src/screens/salonChoiceDetails';

const salon = { locationName: 'Studio', orgName: 'Studio', city: 'Warszawa' };
const role = 'Właściciel';

test('distinguishes locations with the same name by city without repeating the company', () => {
  expect(salonChoiceDetails(salon, role)).toBe('Warszawa · Właściciel');
  expect(salonChoiceDetails({ ...salon, city: 'Kraków' }, role)).toBe('Kraków · Właściciel');
});

test('includes a distinct company before the city and role', () => {
  expect(salonChoiceDetails({ ...salon, orgName: 'Grupa' }, role)).toBe(
    'Grupa · Warszawa · Właściciel',
  );
});

test('omits empty details and their separators when there is no city', () => {
  expect(salonChoiceDetails({ ...salon, city: '' }, role)).toBe(role);
  expect(salonChoiceDetails({ ...salon, city: '', orgName: 'Grupa' }, role)).toBe(
    'Grupa · Właściciel',
  );
});
