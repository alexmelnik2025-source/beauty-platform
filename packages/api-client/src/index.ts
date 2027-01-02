/**
 * Types of the VIBNI API, generated from its OpenAPI document — never written by hand.
 * The source is the zod response schemas in apps/api; after changing the API:
 *   OPENAPI_WRITE=1 pnpm --filter @beauty/api exec vitest run test/openapi.spec.ts
 *   pnpm --filter @beauty/api-client generate
 * CI fails while openapi.json or src/schema.d.ts are out of date.
 */
import type { components, operations, paths } from './schema.js';

export type { components, paths };

type Schemas = components['schemas'];

/** A currency a salon can price its services in (ISO 4217); amounts are in hundredths of it. */
export type Currency = NonNullable<
  NonNullable<
    operations['LocationsController_update']['requestBody']
  >['content']['application/json']['currency']
>;

/** The salon page for clients (`GET /v1/public/locations/{slug}`). */
export type PublicLocation = Schemas['PublicLocation'];
/** Owner 02.01.2027: one specialist's own page (`GET …/specialists/{handle}`). */
export type SpecialistPage = Schemas['SpecialistPage'];
export type PublicFreeToday = Schemas['PublicFreeToday'];
/** Booking terms and privacy policy of a salon (`GET …/legal`). */
export type PublicLegalTexts = Schemas['PublicLegalTexts'];
/** Free start times (`GET …/availability`). */
export type Availability = Schemas['Availability'];
export type Slot = Schemas['Slot'];
/** A slot kept for 10 minutes while the client confirms. */
export type Hold = Schemas['Hold'];
export type HoldExtended = Schemas['HoldExtended'];
export type CodeSent = Schemas['CodeSent'];
export type BookingConfirmed = Schemas['BookingConfirmed'];
/** An appointment as the client sees it (manage link). */
export type PromoQuote = Schemas['PromoQuote'];
export type PublicAppointment = Schemas['PublicAppointment'];
/** "My visits" client app. */
export type ClientPerson = Schemas['ClientPerson'];
export type ClientMarketingList = Schemas['ClientMarketingList'];
export type ClientMarketingPreference = Schemas['ClientMarketingPreference'];
export type ClientContact = Schemas['ClientContact'];
/** Task 292: "Twoje wizyty" — how my visits went, in all salons. */
export type ClientVisitSummary = Schemas['ClientVisitSummary'];
export type ClientSignIn = Schemas['ClientSignIn'];
/** Push on this phone (`POST /v1/client/push-devices`): the Expo token, platform and app language. */
export type ClientPushDeviceRegister = NonNullable<
  operations['ClientPushController_register']['requestBody']
>['content']['application/json'];
/**
 * `data.type` of a push to the client app; `data.appointmentId` is the visit to open.
 * `waitlist_offer` (owner 08.12.2026): `data.waitlistEntryId` — open the waiting list in
 * "Moje wizyty" with the held time to confirm or decline.
 */
export type ClientPushType =
  | 'client_confirmation'
  | 'client_awaiting_approval'
  | 'client_reminder_days'
  | 'client_reminder'
  | 'client_rescheduled'
  | 'client_changed'
  | 'client_cancelled'
  | 'visit_summary'
  | 'waitlist_offer';
/** What a push to the client app carries in `data`. */
export type ClientPushData =
  | { type: Exclude<ClientPushType, 'waitlist_offer'>; appointmentId: string }
  | { type: 'waitlist_offer'; waitlistEntryId: string };
export type ClientCodeSent = Schemas['ClientCodeSent'];
export type ClientAppointment = Schemas['ClientAppointment'];
export type ClientAppointmentList = Schemas['ClientAppointmentList'];
export type ClientLoyalty = Schemas['ClientLoyalty'];
export type ClientLoyaltyCard = ClientLoyalty['items'][number];
export type ClientDataExport = Schemas['ClientDataExport'];
/** "Favourite salons" in the client app. */
export type ClientFavorites = Schemas['ClientFavorites'];
export type FavoriteSalon = ClientFavorites['items'][number];
/** "Lista oczekujących" in the client app (task 51). */
export type ClientWaitlist = Schemas['ClientWaitlist'];
export type ClientWaitlistEntry = Schemas['ClientWaitlistEntry'];
/** Owner 08.12.2026: the time held for the client to confirm (`ClientWaitlistEntry.offer`). */
export type ClientWaitlistOffer = NonNullable<ClientWaitlistEntry['offer']>;

/** Salon account: sign-in, the signed-in user, devices. */
export type User = Schemas['User'];
export type Tokens = Schemas['Tokens'];
export type LoginCodeSent = Schemas['LoginCodeSent'];
export type Message = Schemas['Message'];
export type Me = Schemas['Me'];
export type Role = Me['organizations'][number]['role'];
export type Session = Schemas['SessionList'][number];
/** Salon cabinet: organizations, locations and the catalogue. */
export type Organization = Schemas['Organization'];
export type Location = Schemas['Location'];
/** Templates of the legal texts with the salon details filled in. */
export type LegalTemplates = Schemas['LegalTemplates'];
export type ServiceCategory = Schemas['ServiceCategory'];
export type Service = Schemas['Service'];
/** Task 16: the salon's happy hours (a lower price on chosen weekdays and hours). */
export type HappyHours = Schemas['HappyHours'];
export type Staff = Schemas['Staff'];
/** Task 161: "Ochrona przed odwołaniami" — settings, marked clients and one client's history. */
export type CancellationGuard = Schemas['CancellationGuard'];
export type GuardedClients = Schemas['GuardedClients'];
export type GuardedClient = Schemas['GuardedClient'];
/** Task 62: specialists' own prices of services (`GET …/staff-prices`). */
export type StaffPrices = Schemas['StaffPrices'];
/** What a specialist does: hairdresser, barber, nails… (the salon's own words are separate). */
export type Specialty = Staff['specialties'][number];
export type WorkingHours = Schemas['WorkingHours'];
export type TimeOff = Schemas['TimeOff'];
/** Salon cabinet: appointments, client cards, time blocks and the calendar. */
export type Appointment = Schemas['Appointment'];
export type AppointmentStatus = Appointment['status'];
export type AppointmentDetail = Schemas['AppointmentDetail'];
export type VisitPriceQuote = Schemas['VisitPriceQuote'];
export type Customer = Schemas['Customer'];
export type CustomerDetail = Schemas['CustomerDetail'];
export type CustomerTags = Schemas['CustomerTags'];
export type CustomerSegments = Schemas['CustomerSegments'];
export type TimeBlock = Schemas['TimeBlock'];
/** Blocks made at once as "every week" (`POST …/time-blocks/series`). */
export type TimeBlockSeries = Schemas['TimeBlockSeries'];
export type Calendar = Schemas['Calendar'];
/** Salon cabinet: team, staff permissions and invitations. */
export type PermissionCatalog = Schemas['PermissionCatalog'];
export type PermissionKey = PermissionCatalog['permissions'][number]['key'];
export type Permissions = PermissionCatalog['me']['permissions'];
export type StaffCategory = Schemas['StaffCategory'];
export type PermissionMap = StaffCategory['permissions'];
/** Personal exceptions with the sections of a "Specjalista Pro" (28.11.2026). */
export type MemberOverrides = Member['overrides'];
export type Member = Schemas['Member'];
export type Invitation = Schemas['Invitation'];
export type InvitationPreview = Schemas['InvitationPreview'];
export type InvitationAccepted = Schemas['InvitationAccepted'];
/** The bell, Web Push and photos. */
export type Notification = Schemas['Notification'];
export type UnreadCount = Schemas['UnreadCount'];
export type PushPublicKey = Schemas['PushPublicKey'];
export type Photo = Schemas['Photo'];
/** Platform administrators: the email queue. */
export type OutboxStats = Schemas['OutboxStats'];
/** The salon owner's report for a period (task 14). */
export type SalonReport = Schemas['SalonReport'];
/** "Prowizje": each specialist's commission, set by owners and managers (task 373). */
export type StaffCommissions = Schemas['StaffCommissions'];
/** "Produkty": the salon's products and the ones sold at a visit (task 394). */
export type Product = Schemas['Product'];
export type ProductList = Schemas['ProductList'];
/** "Historia magazynu": the changes of a product's pieces in stock (task 440). */
export type StockHistory = Schemas['StockHistory'];
export type Stocktake = Schemas['Stocktake'];
/** Task 475: "Przyjmij dostawę" — what was added and the list after it. */
export type StockDelivery = Schemas['StockDelivery'];
export type InternalUseResult = Schemas['InternalUseResult'];
export type InternalUses = Schemas['InternalUses'];
export type PurchasePrices = Schemas['PurchasePrices'];
export type StockOrders = Schemas['StockOrders'];
export type BaseStock = Schemas['BaseStock'];
export type VisitProductSales = Schemas['VisitProductSales'];
/** Task Q3: the platform's shop — catalogue cards and what clients see. */
export type CatalogProduct = Schemas['CatalogProduct'];
export type CatalogSearch = Schemas['CatalogSearch'];
export type PublicSalonProducts = Schemas['PublicSalonProducts'];
export type PublicShopProduct = Schemas['PublicShopProduct'];
export type PublicShopList = Schemas['PublicShopList'];
export type VisitProducts = Schemas['VisitProducts'];
export type UsedProducts = Schemas['UsedProducts'];
export type VisitReservations = Schemas['VisitReservations'];
/** Fix 3: "Mój sklep" → "Zamówienia" (`GET …/shop/reservations`). */
export type ShopOrders = Schemas['ShopOrders'];
/** "Zamknij kasę": the cash counted in the till at the end of a day (task 232). */
export type TillClose = Schemas['TillClose'];
/** "Bony podarunkowe": gift vouchers sold at the salon's till (task 490). */
export type GiftVoucher = Schemas['GiftVoucher'];
export type GiftVoucherList = Schemas['GiftVoucherList'];
export type GiftVoucherOrder = Schemas['GiftVoucherOrder'];
export type GiftVoucherOrderList = Schemas['GiftVoucherOrderList'];
export type GiftVoucherDetails = Schemas['GiftVoucherDetails'];
export type PublicGiftVoucher = Schemas['PublicGiftVoucher'];
export type VisitVoucherPayments = Schemas['VisitVoucherPayments'];
export type FailedEmail = Schemas['FailedEmail'];
/** Public catalogue of salons with its map. */
export type PublicSalonDirectory = Schemas['PublicSalonDirectory'];
export type PublicSalon = PublicSalonDirectory['items'][number];
/** The salon's loyalty program (owners and managers). */
export type LoyaltyProgram = Schemas['LoyaltyProgram'];
export type LoyaltyAccount = Schemas['LoyaltyAccount'];
export type LoyaltyTransaction = Schemas['LoyaltyTransaction'];
export type LoyaltyReward = Schemas['LoyaltyReward'];
export type LoyaltyCoupon = Schemas['LoyaltyCoupon'];
/** The salon's client tiers (`GET …/loyalty/tiers`). */
export type LoyaltyResults = Schemas['LoyaltyResults'];
export type SalonDayPlan = Schemas['SalonDayPlan'];
export type SalonPlanSettings = Schemas['SalonPlanSettings'];
export type LoyaltyTiers = Schemas['LoyaltyTiers'];
/** Extra stamps or points by specialist and weekday (`GET …/loyalty/bonus-rules`, task 19). */
export type LoyaltyBonusRules = Schemas['LoyaltyBonusRules'];
/** Coupons on a visit and the client's unused ones (`GET …/appointments/{id}/coupons`). */
export type VisitCoupons = Schemas['VisitCoupons'];
/** Task 23: the owner's change log (`GET /v1/organizations/{orgId}/audit-log`). */
export type AuditLog = Schemas['AuditLog'];

/** Body of a successful JSON response: `ResponseOf<'/v1/client/me', 'get'>`. */
export type ResponseOf<
  Path extends keyof paths,
  Method extends keyof paths[Path],
> = paths[Path][Method] extends {
  responses: infer R;
}
  ? {
      [Status in keyof R]: Status extends 200 | 201 | 202
        ? R[Status] extends { content: { 'application/json': infer Body } }
          ? Body
          : never
        : never;
    }[keyof R]
  : never;
/** Task 50: the waiting list — joined, and the entry behind the link in the email. */
export type WaitlistJoined = Schemas['WaitlistJoined'];
export type PublicWaitlistEntry = Schemas['PublicWaitlistEntry'];
/** Task 164: the freed time held for the first client in the queue (link in the offer email). */
export type WaitlistOffer = Schemas['WaitlistOffer'];
/** "Pokaż, co chcesz": the client's example photos for a visit (task 80b). */
export type VisitPhoto = Schemas['VisitPhoto'];
export type VisitPhotoList = Schemas['VisitPhotoList'];
/** Task 165b: reviews after the visit. */
export type ReviewSettings = Schemas['ReviewSettings'];
/** Automation (08.12.2026): «Ustawienia powiadomień» — the salon's own alerts. */
export type StaffAlertSettings = Schemas['StaffAlertSettings'];
export type RebookOffer = Schemas['RebookOffer'];
export type StaffStatement = Schemas['StaffStatement'];
export type TillCheck = Schemas['TillCheck'];
export type VisitReview = Schemas['VisitReview'];
export type PublicReviews = Schemas['PublicReviews'];
export type SalonReviews = Schemas['SalonReviews'];
/** Task 50c: the salon's waiting list in the cabinet. */
export type SalonWaitlist = Schemas['SalonWaitlist'];
export type SalonWaitlistEntry = Schemas['SalonWaitlistEntry'];
/** "Delete account" of a client: what it loses, cancels and keeps, and the answer after it. */
export type AccountDeletion = Schemas['ClientAccountDeletion'];
export type AccountDeleted = Schemas['ClientAccountDeleted'];
