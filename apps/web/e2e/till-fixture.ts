import { execFileSync } from 'node:child_process';
import { expect } from '@playwright/test';

// For fixtures that simulate a visit and its payment both happening yesterday.
// Moving the start alone now represents a late payment.
export function setPaymentOnVisitDay(id: string) {
  expect(moved('visit=' + id, `id = :'visit'::uuid`)).toEqual([id]);
}

/** The same for every paid visit of a salon. */
export function setPaymentsOnVisitDay(locationId: string) {
  expect(moved('location=' + locationId, `location_id = :'location'::uuid`)).not.toEqual([]);
}

function moved(value: string, where: string) {
  const updated = execFileSync(
    'psql',
    [
      (process.env.DATABASE_URL ?? '').split('?')[0]!,
      '-XAtq',
      '-v',
      'ON_ERROR_STOP=1',
      '-v',
      value,
    ],
    {
      encoding: 'utf8',
      input: `UPDATE appointment SET paid_at = start_at
        WHERE ${where} AND paid_at IS NOT NULL RETURNING id;`,
    },
  );
  return updated.trim().split('\n').filter(Boolean);
}
