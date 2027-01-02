import { z } from 'zod';
import type {
  AppointmentSource,
  AppointmentStatus,
  CancelledBy,
  ClientType,
  Language,
  Locale,
  MembershipRole,
  MembershipStatus,
  PaymentMethod,
  Skill,
  Specialty,
} from '../generated/prisma/client';

/** Languages a salon or staff member speaks with clients (be = Belarusian). */
export const LANGUAGES = [
  'pl',
  'uk',
  'ru',
  'be',
  'en',
  'sq',
  'ar',
  'hy',
  'az',
  'bn',
  'bg',
  'zh',
  'hr',
  'cs',
  'da',
  'nl',
  'et',
  'fi',
  'fr',
  'ka',
  'de',
  'el',
  'he',
  'hi',
  'hu',
  'it',
  'ja',
  'kk',
  'ko',
  'lv',
  'lt',
  'mk',
  'no',
  'fa',
  'pt',
  'ro',
  'sr',
  'sk',
  'sl',
  'es',
  'sv',
  'th',
  'tr',
  'uz',
  'vi',
] as const satisfies Language[];
export const languageSchema = z.enum(LANGUAGES);

/** What a specialist does (the whole beauty trade); the salon's own words go to customSpecialty. */
export const specialtySchema = z.enum([
  'hairdresser',
  'barber',
  'nails',
  'cosmetologist',
  'brows_lashes',
  'makeup',
  'massage',
] satisfies Specialty[]);

/** What a specialist is good at: a short fixed list, marked by the salon (owner 02.01.2027). */
export const skillSchema = z.enum([
  'curly_hair',
  'long_hair',
  'fade',
  'beard_styling',
  'kids',
  'blonde',
  'grey_coverage',
  'nail_art',
  'sensitive_skin',
] satisfies Skill[]);

/** Interface and email languages. */
export const localeSchema = z.enum([
  'pl',
  'uk',
  'ru',
  'en',
  'tr',
  'sq',
  'lt',
  'de',
  'fr',
  'es',
  'it',
  'pt',
  'lv',
  'et',
  'cs',
  'sk',
  'nl',
  'ro',
  'bg',
  'hr',
  'sl',
  'da',
  'sv',
  'fi',
  'el',
  'hu',
] satisfies Locale[]);

export const appointmentStatusSchema = z.enum([
  'held',
  'confirmed',
  'cancelled',
  'expired',
  'completed',
  'no_show',
] satisfies AppointmentStatus[]);

/** online = booked by the client, manual = entered by the salon. */
export const appointmentSourceSchema = z.enum(['online', 'manual'] satisfies AppointmentSource[]);

/** Who cancelled an appointment. */
export const cancelledBySchema = z.enum(['customer', 'salon'] satisfies CancelledBy[]);

/** Role of a salon team member in an organization. */
export const membershipRoleSchema = z.enum([
  'owner',
  'manager',
  'staff',
] satisfies MembershipRole[]);

/** invited = has not signed in to the team yet, active = works in it. */
export const membershipStatusSchema = z.enum(['invited', 'active'] satisfies MembershipStatus[]);

/** Where a salon session was opened. */
export const clientTypeSchema = z.enum(['web', 'mobile'] satisfies ClientType[]);

/** Task 227: how the client paid, as the staff marked it. */
export const paymentMethodSchema = z.enum([
  'cash',
  'card',
  'blik',
  'transfer',
  'other',
] satisfies PaymentMethod[]);

// The lists above must name every database value: adding one to the schema fails here.
type Missing<Db extends string, Listed extends string> =
  Exclude<Db, Listed> extends never ? true : never;
const _everyValueListed: [
  Missing<Language, z.infer<typeof languageSchema>>,
  Missing<Locale, z.infer<typeof localeSchema>>,
  Missing<AppointmentStatus, z.infer<typeof appointmentStatusSchema>>,
  Missing<MembershipRole, z.infer<typeof membershipRoleSchema>>,
  Missing<MembershipStatus, z.infer<typeof membershipStatusSchema>>,
  Missing<ClientType, z.infer<typeof clientTypeSchema>>,
  Missing<AppointmentSource, z.infer<typeof appointmentSourceSchema>>,
  Missing<CancelledBy, z.infer<typeof cancelledBySchema>>,
  Missing<Specialty, z.infer<typeof specialtySchema>>,
  Missing<PaymentMethod, z.infer<typeof paymentMethodSchema>>,
] = [true, true, true, true, true, true, true, true, true, true];
void _everyValueListed;
