import { expect, it } from 'vitest';
import { ruleLines } from '../src/guard';
import { DICTIONARIES, fill } from '../src/i18n';
import { rewardLimits } from '../src/rewardEdit';

it.each([
  [
    'pl',
    'Zwykły odstęp (dni): 1',
    'Zwykle (dni): 1 · średnia: 2 · powroty: 3',
    'min. wizyt: 1',
    'czas na powrót (dni): 1',
    'ważność kuponu (dni): 1',
    'Odwołania lub przeniesienia: 3 · okres (dni): 1',
  ],
  [
    'en',
    'Usual gap (days): 1',
    'Usually (days): 1 · average: 2 · returns: 3',
    'min. visits: 1',
    'return window (days): 1',
    'coupon validity (days): 1',
    'Cancellations or moves: 3 · period (days): 1',
  ],
] as const)(
  'handles singular intervals and thresholds in %s',
  (locale, rhythm, report, tier, bonus, coupon, guard) => {
    const t = DICTIONARIES[locale];
    expect.soft(fill(t.clients.rhythm, { days: '1' })).toBe(rhythm);
    expect
      .soft(fill(t.reports.returnIntervalCount, { median: '1', average: '2', n: '3' }))
      .toBe(report);
    expect.soft(fill(t.loyalty.tierFromVisits, { count: '1' })).toBe(tier);
    expect.soft(fill(t.loyalty.bonusWithinLine, { days: '1' })).toBe(bonus);
    expect
      .soft(rewardLimits({ couponValidityDays: 1, serviceIds: [] }, new Map(), t.loyalty, fill))
      .toBe(coupon);
    expect
      .soft(
        ruleLines(
          {
            enabled: true,
            maxChanges: 3,
            windowHours: 24,
            lateCancelMinutes: null,
            maxNoShows: null,
            action: 'phone_only',
            version: 1,
          },
          t,
        ),
      )
      .toEqual([guard]);
  },
);

it('shows a saved one-hour cancellation window in English', () => {
  expect(
    ruleLines(
      {
        enabled: true,
        maxChanges: 3,
        windowHours: 1,
        lateCancelMinutes: null,
        maxNoShows: null,
        action: 'phone_only',
        version: 1,
      },
      DICTIONARIES.en,
    ),
  ).toEqual(['Cancellations or moves: 3 within 1 h']);
});
