import { z } from 'zod';
import { LOCALES } from '../auth/auth.schemas';
import { birthday } from '../booking/booking.schemas';

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ message: 'must be a valid email address' }));

export const requestClientCodeSchema = z.object({
  email,
  /** Language of the email with the code. */
  locale: z.enum(LOCALES).default('pl'),
});

export const verifyClientCodeSchema = z.object({
  email,
  code: z.string().regex(/^\d{6}$/, 'the code has 6 digits'),
  locale: z.enum(LOCALES).optional(),
  /** web: the session is an httpOnly cookie. mobile: the token is returned in the body. */
  clientType: z.enum(['web', 'mobile']).default('web'),
});

export const listClientAppointmentsSchema = z.object({
  /** upcoming: not finished yet, soonest first. past: finished or cancelled, newest first. */
  scope: z.enum(['upcoming', 'past']).default('upcoming'),
});

export const updatePersonSchema = z
  .object({
    locale: z.enum(LOCALES).optional(),
    /** «Czym Cię stylizowaliśmy»: false = no list of the products used at a visit (email, push). */
    receiveVisitSummary: z.boolean().optional(),
    /**
     * "Mój dzień urodzin" (owner 26.12.2026): day and month, "MM-DD" ("02-29" allowed), no year;
     * null removes it. Written to all the client's salon cards too.
     */
    birthday: birthday.nullable().optional(),
  })
  .refine(
    (v) =>
      v.locale !== undefined || v.receiveVisitSummary !== undefined || v.birthday !== undefined,
    { message: 'send locale, receiveVisitSummary or birthday' },
  );

export type RequestClientCodeInput = z.infer<typeof requestClientCodeSchema>;
export type VerifyClientCodeInput = z.infer<typeof verifyClientCodeSchema>;
export type ListClientAppointmentsInput = z.infer<typeof listClientAppointmentsSchema>;
export type UpdatePersonInput = z.infer<typeof updatePersonSchema>;

/** Task 10d: the client picks one of their coupons for an upcoming visit. */
export const clientApplyCouponSchema = z.object({ couponId: z.uuid() });
export type ClientApplyCouponInput = z.infer<typeof clientApplyCouponSchema>;
