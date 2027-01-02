import { execFileSync } from 'node:child_process';
import { expect } from '@playwright/test';

// For fixtures that simulate a visit and its payment both happening yesterday.
// Moving the start alone now represents a late payment.
export function setPaymentOnVisitDay(id: string) {
  const updated = execFileSync(
    'psql',
    [
      (process.env.DATABASE_URL ?? '').split('?')[0]!,
      '-XAtq',
      '-v',
      'ON_ERROR_STOP=1',
      '-v',
      'visit=' + id,
    ],
    {
      encoding: 'utf8',
      input: `UPDATE appointment SET paid_at = start_at
        WHERE id = :'visit'::uuid AND paid_at IS NOT NULL RETURNING id;`,
    },
  );
  expect(updated.trim()).toBe(id);
}
