import { expect, it } from 'vitest';
import { ratesChange, ratesForm } from '../src/services';

it('retries only the missing duration on a copy whose staff price was already saved', () => {
  const price = { staffId: 'anna', priceGrosze: 0 };
  const duration = { staffId: 'anna', durationMinutes: 45 };
  const rates = {
    prices: [
      { serviceId: 'original', ...price },
      { serviceId: 'copy', ...price },
    ],
    durations: [{ serviceId: 'original', ...duration }],
  };
  const copy = { id: 'copy', priceGrosze: 1500, durationMinutes: 30 };
  expect(ratesChange(rates, copy, ratesForm(rates, 'original'), ['anna'])).toEqual({
    ok: true,
    prices: null,
    durations: [duration],
  });
});
