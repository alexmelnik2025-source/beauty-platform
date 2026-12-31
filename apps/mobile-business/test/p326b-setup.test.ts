import { expect, it } from 'vitest';
import { setupFinished, setupState } from '../src/setup';

const ready = {
  services: [{ active: true, id: 'cut' }],
  staff: [{ active: true, id: 'a', serviceIds: ['cut'] }],
  location: { bookingTerms: 'Terms', privacyPolicy: 'Privacy', onlineBookingEnabled: true },
  hoursSet: true,
} as Parameters<typeof setupState>[0];

it.each([undefined, 'false', 1])('requires confirmed hours on re-entry (%s)', (hoursSet) => {
  const first = setupState(ready);
  const next = setupState({ ...ready, hoursSet: hoursSet as unknown as boolean });
  expect(next.find((s) => s.step === 'hours')?.done).toBe(false);
  expect(setupFinished(next)).toBe(false);
  expect(setupFinished(first)).toBe(true);
});

it.each([null, { done: 'false' }])('keeps the card open for an incomplete row %j', (row) => {
  expect(setupFinished([{ done: true }, row as never])).toBe(false);
});
