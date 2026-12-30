import { z } from 'zod';

/** Query integers use decimal digits only, without implicit hex or exponent conversion. */
export const queryInt = (min: number, max = Number.MAX_SAFE_INTEGER) =>
  z.preprocess(
    (value) => (typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value),
    z.number().int().min(min).max(max),
  );

export function checkPageOffset(
  { page, pageSize }: { page: number; pageSize: number },
  ctx: z.RefinementCtx,
) {
  if (!Number.isSafeInteger((page - 1) * pageSize)) {
    ctx.addIssue({ code: 'custom', path: ['page'], message: 'Page offset is too large' });
  }
}
