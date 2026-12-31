import { expect, it } from '@jest/globals';
import { type DayVisit } from '../src/day';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { dayVisitLabel } from '../src/screens/useDayList';

const visit: DayVisit = {
  id: 'visit',
  start: '09:35',
  end: '10:15',
  status: 'confirmed',
  service: 'Strzyżenie',
  staff: 'Anna',
  staffId: 'staff',
  customer: 'Jan Kowalski',
  phone: '+48123456789',
  waiting: false,
  birthday: false,
};

it.each(LOCALES)(
  'names the client or localized walk-in without exposing contacts in %s',
  (locale) => {
    const { walkIn } = DICTIONARIES[locale].day;
    for (const customer of [visit.customer, null]) {
      const label = dayVisitLabel({ ...visit, customer }, walkIn);
      expect(label).toContain(visit.start);
      expect(label).toContain(customer ?? walkIn);
      expect(label).toContain(visit.service);
      expect(label).not.toContain(visit.phone);
    }
  },
);
it('distinguishes pending approval even on a birthday', () => {
  const { walkIn } = DICTIONARIES.ru.day;
  const birthday = { ...visit, birthday: true };
  const pending = dayVisitLabel({ ...birthday, waiting: true }, walkIn);
  expect(pending).not.toBe(dayVisitLabel(birthday, walkIn));
  expect(pending).toContain(visit.start);
  expect(pending).toContain(visit.customer);
  expect(pending).toContain(visit.service);
});
