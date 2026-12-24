import { expect, it, jest } from '@jest/globals';
import type { BusinessApi } from '../src/api';
import type { DayVisit } from '../src/day';
import { pl as t } from '../src/locales/pl';
import { SalonReadCache } from '../src/screens/HistoryScreen';
import { NoticeDayScreen } from '../src/screens/NoticeDayScreen';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  useState: (initial: unknown) => [initial, jest.fn()],
  useEffect: (effect: () => void) => effect(),
}));

it('reuses only a successful nonempty day for the same salon session and date', async () => {
  const days = new SalonReadCache<DayVisit[]>();
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    role: 'owner',
    orgName: 'Org',
    locationName: 'Salon',
    city: '',
    currency: 'PLN',
  } as const;
  const calendar = jest
    .fn(async (_org: string, _loc: string, date: string) => ({
      location: { timezone: 'UTC' },
      appointments: [
        {
          id: 'one',
          date,
          time: '10:00',
          start: date + 'T10:00Z',
          end: date + 'T11:00Z',
          service: { name: 'Cut' },
          customer: { name: 'Eva' },
        },
      ],
    }))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ location: { timezone: 'UTC' }, appointments: [] });
  const api = { calendar } as unknown as BusinessApi;
  const open = async (date: string, selection = salon) => {
    const content = NoticeDayScreen({
      api,
      salon: selection,
      days,
      date,
      t,
      locale: 'pl',
      onVisit: jest.fn(),
      onBack: jest.fn(),
    });
    content.type(content.props);
    await new Promise<void>((resolve) => setImmediate(resolve));
  };
  const date = '2026-12-15';
  await open(date);
  await open(date);
  await open(date);
  await open(date);
  expect(calendar).toHaveBeenCalledTimes(3);
  expect(days.peek(salon, date)?.[0]?.id).toBe('one');
  await open(date, { ...salon });
  await open('2026-12-16');
  expect(calendar).toHaveBeenCalledTimes(5);
});
