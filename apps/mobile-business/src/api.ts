import { inUsa } from './american';
import { hoursWarning, type HoursWarning } from '../../shared/hoursWarning';
import { readServerClock } from './serverClock';
import type { ShopStock, StockChange } from '../../shared/shopStock';
import type { BusinessNetwork } from './network';
import type { BonusRulesSave } from './bonusRules';
import type { EarnRulesSave } from './earnRules';
import type { TiersSave } from './tiers';
import type {
  AppointmentDetail,
  Calendar,
  CustomerDetail,
  LegalTemplates,
  Location,
  LoginCodeSent,
  Me,
  PermissionCatalog,
  CatalogProduct,
  CatalogSearch,
  Product,
  ProductList,
  PurchasePrices,
  StockOrders,
  BaseStock,
  SalonReport,
  StockHistory,
  Stocktake,
  InternalUseResult,
  StockDelivery,
  StaffCommissions,
  TillCheck,
  TillClose,
  Tokens,
  VisitProductSales,
  VisitReservations,
  components,
  paths,
} from '@beauty/api-client';
import type { ReportReason } from './screens/reportWords';
import type { MessagesChanges, NotificationKind } from './messages';
import type { SalonChanges } from './salon';
import type { NewLocationBody } from './newSalon';
import type { StaffChange } from './staffProfile';
import type { PermissionMap } from './rights';
import type { PublicHours } from './openNow';
import type { BRAND_COLORS } from './palette';
import type { ContactsChange, NewCustomer } from './clientContacts';
import { paymentBody, type PaymentMethod } from './payment';

/**
 * The business app's connection to the API: sign-in with a code (no password),
 * the signed-in user's salons and the day calendar. No React Native imports here,
 * so the same code is tested with Vitest (test/api.test.ts).
 */

/** One of the nine presets; black means none. */
export type BrandColor = (typeof BRAND_COLORS)[number];
export type Seller = components['schemas']['Seller'];
export type SellerProfile = components['schemas']['SellerProfile'];
export type SubmitSellerProfile =
  paths['/v1/organizations/{orgId}/sellers/{sellerId}/profile']['put']['requestBody']['content']['application/json'];
export type ProductFormSettings = components['schemas']['ProductFormSettings'];
export type ProductFormBody = ProductFormSettings['drafts'][number];
export type ShippingOrder = components['schemas']['ShippingOrder'];
export type ShippingAction =
  paths['/v1/organizations/{orgId}/locations/{locationId}/shop/orders/{orderId}/status']['post']['requestBody']['content']['application/json'];
export type OrderReturns = components['schemas']['OrderReturns'];
export type OrderReturn = components['schemas']['OrderReturn'];
export type ReturnAction =
  paths['/v1/organizations/{orgId}/locations/{locationId}/shop/orders/{orderId}/returns/{returnId}/status']['post']['requestBody']['content']['application/json'];
export type ShopPolicyChange =
  { shopReservationDays: number } | { shopPaused: boolean } | { shopLowStockAt: number | null };
export type ShippingSettings = Pick<Location, 'shopFulfillment'> &
  Partial<Pick<Location, 'shippingPriceGrosze' | 'freeShippingFromGrosze' | 'shippingNote'>>;
export type CounterProduct = components['schemas']['CounterProducts']['products'][number];
/** With the percent of a salon in the USA, which is added to the sum of a sale. */
export type CounterGoods = CounterProduct[] & { salesTaxPercent?: number };
export type CounterVisit = components['schemas']['CounterClients']['visits'][number];
export type CounterSale = components['schemas']['CounterSale'];
export type CounterSaleBody =
  paths['/v1/organizations/{orgId}/locations/{locationId}/counter-sales']['post']['requestBody']['content']['application/json'];
export type ShopOrders = components['schemas']['ShopOrders'];
export type Locale =
  | 'pl'
  | 'uk'
  | 'ru'
  | 'en'
  | 'lt'
  | 'de'
  | 'fr'
  | 'es'
  | 'it'
  | 'pt'
  | 'lv'
  | 'et'
  | 'cs'
  | 'sk'
  | 'nl'
  | 'ro'
  | 'bg'
  | 'hr'
  | 'sl'
  | 'da'
  | 'sv'
  | 'fi'
  | 'el'
  | 'hu';
export type LocationList = components['schemas']['LocationList'];
export type LocationCountry = components['schemas']['LocationCountries'][number];
export type { LegalTemplates };
export type Organization = components['schemas']['Organization'];
export type StaffList = components['schemas']['StaffList'];
type MergePreview = components['schemas']['CustomerMergePreview'];
export type MergePair = MergePreview['pairs'][number];
export type CustomerExport = components['schemas']['CustomerExport'];
export type AnonymizedCustomer = components['schemas']['AnonymizedCustomer'];
export type WorkingHours = components['schemas']['WorkingHours'];
export type TimeOff = components['schemas']['TimeOff'];
export type TimeOffList = components['schemas']['TimeOffList'];
export type CustomerList = components['schemas']['CustomerList'];
export type CustomerTags = components['schemas']['CustomerTags'];
/** Task 273: how many clients each quick filter of the client list would show. */
export type CustomerSegments = components['schemas']['CustomerSegments'];
export type LoyaltyAccount = components['schemas']['LoyaltyAccount'];
export type VisitCoupons = components['schemas']['VisitCoupons'];
/** Task 492: "Bony podarunkowe". */
export type Checkout = NonNullable<
  paths['/v1/organizations/{orgId}/locations/{locationId}/appointments/{appointmentId}/payment']['post']['requestBody']['content']['application/json']['checkout']
>;

export type GiftVoucher = components['schemas']['GiftVoucher'];
export type GiftVoucherList = components['schemas']['GiftVoucherList'];
/** Ordered in the client app, waiting to be paid for here. */
export type GiftVoucherOrder = components['schemas']['GiftVoucherOrder'];
export type GiftVoucherOrderList = components['schemas']['GiftVoucherOrderList'];
export type GiftVoucherSettings = components['schemas']['GiftVoucherSettings'];
export type GiftVoucherDetails = components['schemas']['GiftVoucherDetails'];
/** Task Q4: Base (BaseLinker) of the salon — never the token, only its last 4 characters. */
export type BaseIntegration = components['schemas']['BaseIntegration'];
export type BaseSyncRun = components['schemas']['BaseSyncRun'];
/** Task 542: what was paid with gift vouchers for one visit. */
export type VisitVoucherPayments = components['schemas']['VisitVoucherPayments'];
/** What is left on the voucher typed while settling a visit. */
export type VisitVoucherBalance = components['schemas']['VisitVoucherBalance'];
/** N16: what the bonus program gave and cost. */
export type LoyaltyResults = components['schemas']['LoyaltyResults'];
export type SalonDayPlan = components['schemas']['SalonDayPlan'];
export type SalonPlanSettings = components['schemas']['SalonPlanSettings'];
export type SavePlanSettings =
  paths['/v1/organizations/{orgId}/locations/{locationId}/reports/plan-settings']['put']['requestBody']['content']['application/json'];
export type LoyaltyTiers = components['schemas']['LoyaltyTiers'];
export type LoyaltyBonusRules = components['schemas']['LoyaltyBonusRules'];
/** Task 206: the salon's loyalty program, its rewards and operations. */
export type LoyaltyProgram = components['schemas']['LoyaltyProgram'];
export type LoyaltyReward = components['schemas']['LoyaltyReward'];
export type LoyaltyTransaction = components['schemas']['LoyaltyTransaction'];
export type LoyaltyCoupon = components['schemas']['LoyaltyCoupon'];
/** What PUT …/loyalty/program takes: every setting plus the version read. */
export type LoyaltyProgramSave = Pick<LoyaltyProgram, 'enabled' | 'version'> &
  Partial<Omit<LoyaltyProgram, 'earnRules'>>;
/** A new reward as the server takes it: a discount in % or a free service, for stamps or points. */
export interface NewLoyaltyReward {
  name: string;
  kind: 'discount_percent' | 'free_service';
  discountPercent: number | null;
  freeServiceId: string | null;
  cost: number;
  /** Task 348: days the coupon is valid after it was taken; null = no limit (the default). */
  couponValidityDays?: number | null;
  /** Task 348: the coupon works only for these services; empty = any service (the default). */
  serviceIds?: string[];
}
export type GuardedClient = components['schemas']['GuardedClient'];
/** Task 207: the salon's cancellation protection and the clients it marks now. */
export type CancellationGuard = components['schemas']['CancellationGuard'];
export type GuardedClients = components['schemas']['GuardedClients'];
export type TimeBlock = components['schemas']['TimeBlock'];
export type TimeBlockList = components['schemas']['TimeBlockList'];
export type TimeBlockSeries = components['schemas']['TimeBlockSeries'];
export type OpenVisits = components['schemas']['OpenVisits'];
export type NotificationList = components['schemas']['NotificationList'];
export type RebookOffer = components['schemas']['RebookOffer'];
/** Task 80b: the client's example photos for a visit (signed links, valid for an hour). */
export type VisitPhotoList = components['schemas']['VisitPhotoList'];
/** Task 325: the salon's photos on the booking page. */
export type SalonPhoto = components['schemas']['Photo'];
export type SalonProfileSteps = components['schemas']['SalonProfileSteps'];
export type TeamPortfolio = components['schemas']['TeamPortfolio'];
/** `invib`: what has become of the work in InVib; missing from an older server. */
export type PortfolioPhotos = (components['schemas']['PortfolioPhotos'][number] &
  Partial<Pick<components['schemas']['OwnPortfolio'][number], 'invib'>>)[];
/** N09: the client's visit before this one; null when there was none to show. */
export type LastVisit = components['schemas']['LastVisit'];
/** N07: private photos of the result; signed links, valid for an hour. */
export type ResultPhotoList = components['schemas']['ResultPhotoList'];
/** N11: the same photos of one client, by visits. */
export type ClientPhotoList = components['schemas']['CustomerResultPhotos'];
export type VisitInvibWork = components['schemas']['VisitInvibWork'];
export type InvibStyles = components['schemas']['InvibStyles'];
export type InvibState = NonNullable<VisitInvibWork['work']>['state'];
export type ServiceList = components['schemas']['ServiceList'];
export type PromoCodeList = components['schemas']['PromoCodeList'];
export type PromoTerms = Omit<PromoCodeList[number], 'status' | 'uses' | 'id' | 'version'>;
export type ReferralSettings = components['schemas']['ReferralSettings'];
/** Task 99: cheaper hours of the salon (happy hours). */
export type HappyHours = components['schemas']['HappyHours'];
/** One rule as the server takes it (the whole list is saved at once). */
export interface HappyHourRule {
  kind?: HappyHours['rules'][number]['kind'];
  lastMinuteHours?: number | null;
  weekdays?: number[];
  start?: string;
  end?: string;
  discountPercent: number;
  staffIds: string[];
  serviceIds: string[];
}
/** Task 93: the salon's service categories (the order of the price list). */
export type ServiceCategoryList = components['schemas']['ServiceCategoryList'];
/** What the owner or a manager changes in a service from the app. */
export interface ServiceChange {
  version: number;
  /** Task 314: the name and the description (null = none). */
  name?: string;
  description?: string | null;
  priceGrosze?: number;
  durationMinutes?: number;
  active?: boolean;
  /** Task 311: another category; null = without a category. */
  categoryId?: string | null;
  /** Task 317: the break after it (not shown to clients) and example photos when booking. */
  bufferMinutes?: number;
  wishPhotos?: boolean;
}
/** Task 310: a new service as the server takes it (a copy — "Duplikuj" — or task 313's new one). */
export interface NewService {
  name: string;
  description: string | null;
  durationMinutes: number;
  bufferMinutes: number;
  priceGrosze: number;
  active: boolean;
  categoryId: string | null;
  color: string | null;
  wishPhotos: boolean;
  staffIds: string[];
}
/** Task 310: own prices and durations of specialists (only the ones that differ). */
export type StaffPrices = components['schemas']['StaffPrices'];
/** Task 92: the team — people with access and the invitations of the last 30 days. */
export type MemberList = components['schemas']['MemberList'];
/** Task 331: categories of specialists with their rights. */
export type StaffCategoryList = components['schemas']['StaffCategoryList'];
export type Invitation = components['schemas']['Invitation'];
export type InvitationList = components['schemas']['InvitationList'];
/** What the owner (or a manager, for specialists) sends to give someone access. */
export interface NewInvitation {
  email: string;
  phone?: string;
  role: 'manager' | 'staff';
  locationIds: string[];
  /** A specialist's calendar profile without an account: the new account takes it over. */
  staffMemberId?: string;
  locale: Locale;
}
/** Task 150: who changed what in the salon (owner only). */
export type AuditLog = components['schemas']['AuditLog'];
export type DaySettlement = components['schemas']['DaySettlement'];
export type Shift = DaySettlement['staff'][number];
export type FiscalReport = NonNullable<NonNullable<TillClose['close']>['fiscal']>;
export type DaySummary = components['schemas']['DaySummary'];
export type DayNet = components['schemas']['DayNet'];
export type DayReport = components['schemas']['DayReport'];
export type VatSettings = components['schemas']['VatSettings'];
/** Task 201: the salon's reviews (task 165b) in the app. */
export type SalonReviews = components['schemas']['SalonReviews'];
export type ReviewSettings = components['schemas']['ReviewSettings'];
export type Availability = components['schemas']['Availability'];
/** Task 94: clients waiting for a free time (owner and manager only). */
export type SalonWaitlist = components['schemas']['SalonWaitlist'];
/** «Мои клиенты» and «Ждут места ко мне»: only the signed-in specialist's own. */
export type MyClientList = components['schemas']['MyClientList'];
export type MyWaitlist = components['schemas']['MyWaitlist'];
export type VisitPriceQuote = components['schemas']['VisitPriceQuote'];
/** What the salon sends to book a client (phone call, walk-in); see NewVisitScreen. */
export interface NewAppointment {
  skipConfirmation?: boolean;
  allowOutsideHours?: boolean;
  serviceId: string;
  staffId: string;
  /** ISO instant on a 5-minute mark. */
  start: string;
  customerId?: string;
  customer?: { name: string; phone: string; email?: string; locale?: Locale };
  /** A client from «Ждут места ко мне»: the server knows their contacts. */
  waitlistEntryId?: string;
  note?: string;
  /** A walk-in entered afterwards (today or yesterday): saved as "came". */
  alreadyHappened?: boolean;
  /** With alreadyHappened: paid too, so loyalty stamps or points are earned. */
  paid?: boolean;
  /** Task 227: with paid, how the client paid. */
  paymentMethod?: PaymentMethod;
  /** With paid in the USA: the sum with sales tax that was shown. */
  dueGrosze?: number;
}
export type {
  AppointmentDetail,
  Calendar,
  CustomerDetail,
  Location,
  LoginCodeSent,
  Me,
  PermissionCatalog,
  CatalogProduct,
  CatalogSearch,
  Product,
  ProductList,
  PurchasePrices,
  StockOrders,
  BaseStock,
  SalonReport,
  StockHistory,
  Stocktake,
  InternalUseResult,
  StockDelivery,
  StaffCommissions,
  TillCheck,
  TillClose,
  Tokens,
  VisitProductSales,
  VisitReservations,
};

/** Where the refresh token lives: Keychain/Keystore on phones, browser storage in the web preview. */
export interface TokenStore {
  get(): Promise<string | null>;
  set(value: string | null): Promise<void>;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    /** What the server added, e.g. { path: 'customerId', message: '<id>' } (task 332). */
    readonly details: { path: string; message: string }[] = [],
    /** 409 APPOINTMENTS_IN_THE_WAY: how many visits, when this person may know it. */
    readonly affectedCount?: number,
    readonly hoursWarning?: HoursWarning,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export type Contact = { email: string } | { phone: string };

/**
 * What the person typed on the sign-in screen: an email, or a phone number.
 * Nine digits without a country code are a Polish number (+48); on a phone or in a salon in the
 * USA the number has ten digits instead (+1).
 */
export function parseContact(input: string): Contact | null {
  const value = input.trim();
  if (value.includes('@')) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? { email: value.toLowerCase() } : null;
  }
  const phone = value.replace(/[\s()-]/g, '');
  if (inUsa()) {
    const digits = phone.replace(/\./g, '');
    if (/^1?[2-9]\d{9}$/.test(digits)) return { phone: `+1${digits.slice(-10)}` };
  } else if (/^\d{9}$/.test(phone)) return { phone: `+48${phone}` };
  if (/^00[1-9]\d{6,14}$/.test(phone)) return { phone: `+${phone.slice(2)}` };
  return /^\+[1-9]\d{6,14}$/.test(phone) ? { phone } : null;
}

/** Task 220: the accountant's CSV of a period, as the server named it. */
/** The filters of the client list (also for its CSV, task 275); empty values are left out. */
export interface ClientFilters {
  search?: string;
  inactiveDays?: number;
  tag?: string;
  birthdayDays?: number;
  consented?: boolean;
  newDays?: number;
  overdue?: boolean;
  noShows?: boolean;
  once?: boolean;
}

export function setClientFilters(query: URLSearchParams, f: ClientFilters): void {
  if (f.search?.trim()) query.set('search', f.search.trim());
  if (f.inactiveDays) query.set('inactiveDays', String(f.inactiveDays));
  if (f.tag) query.set('tag', f.tag);
  // Task 240: only birthdays in the next `birthdayDays` days, soonest first.
  if (f.birthdayDays) query.set('birthdayDays', String(f.birthdayDays));
  // Task 245: only clients who agreed to the salon messages.
  if (f.consented) query.set('marketing', 'yes');
  // Task 248: only clients whose first visit was in the last `newDays` days, newest first.
  if (f.newDays) query.set('newDays', String(f.newDays));
  // Task 262: only regular clients past their usual break with nothing booked.
  if (f.overdue) query.set('overdue', 'yes');
  // Task 264: only clients who did not come at least once in the last year.
  if (f.noShows) query.set('noShows', 'yes');
  // Task 270: only clients who came once and have nothing booked.
  if (f.once) query.set('once', 'yes');
}

/** Task 279: the order of the client list. */
/** Task 279 (281: `next` — the nearest booked visit first; 283: `paid` — who paid the most). */
export type ClientSort = 'name' | 'recent' | 'visits' | 'next' | 'paid';

export interface CsvFile {
  fileName: string;
  csv: string;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

interface ApiSession {
  // A rotation can issue the same access token. The object identifies the credentials used.
  credentials?: Pick<Tokens, 'accessToken'>;
  refreshing?: Promise<boolean>;
  /** The phone could not save this refresh token: it works until the app is closed. */
  unsavedToken?: string;
}

/** One line of a delivery; the price, batch and expiry date only when written. */
export interface DeliveryItem {
  productId: string;
  quantity: number;
  unitPriceGrosze?: number;
  lotCode?: string;
  expiresOn?: string;
}

export class BusinessApi {
  private session: ApiSession = {};
  private tokenWrite: Promise<void> = Promise.resolve();
  private requestLocale: Locale = 'pl';

  private get accessToken(): string | null {
    return this.session.credentials?.accessToken ?? null;
  }

  setRequestLocale(locale: Locale) {
    this.requestLocale = locale;
  }

  constructor(
    private readonly baseUrl: string,
    private readonly store: TokenStore,
    private readonly fetchFn: FetchFn = (input, init) => fetch(input, init),
    private readonly deviceName = 'Business app',
    private readonly network?: BusinessNetwork,
  ) {}

  private receive<T>(
    path: string,
    init: RequestInit,
    decode: (response: Response) => T | Promise<T>,
  ): Promise<T> {
    const send = async () => {
      const sentAt = Date.now();
      const response = await this.fetchFn(this.baseUrl + path, init);
      // A read can be answered by a cache with the time of an older answer.
      if (init.method !== 'GET') readServerClock(response, sentAt);
      return decode(await checkedResponse(response));
    };
    return this.network
      ? this.network.send(send, init.method === 'GET', init.signal, path)
      : send();
  }

  get signedIn(): boolean {
    return this.accessToken !== null;
  }

  /** Sends a 6-digit code to the email, or for a phone number by SMS (or to the invitation's email). */
  requestCode(contact: Contact, locale: Locale): Promise<LoginCodeSent> {
    this.requestLocale = locale;
    return this.call<LoginCodeSent>('POST', '/v1/auth/code', { ...contact, locale }, false, locale);
  }

  /** Signs in; an invited person gets their account and salon role on the first sign-in. */
  async verifyCode(contact: Contact, code: string, locale: Locale): Promise<Tokens> {
    const previous = this.session;
    this.requestLocale = locale;
    const tokens = await this.requestTokens(
      '/v1/auth/code/verify',
      {
        ...contact,
        code,
        locale,
        clientType: 'mobile',
        deviceName: this.deviceName,
      },
      locale,
    );
    if (this.session !== previous) throw new ApiError(401, 'Session changed');
    const session: ApiSession = { credentials: { accessToken: tokens.accessToken } };
    this.session = session;
    if (tokens.refreshToken) await this.keepRefreshToken(session, tokens.refreshToken);
    else await this.writeRefreshToken(null);
    if (this.session !== session) throw new ApiError(401, 'Session changed');
    return tokens;
  }

  /** On app start: signs in again with the saved refresh token. False = show the sign-in screen. */
  async restore(): Promise<boolean> {
    return this.refresh();
  }

  async signOut(): Promise<void> {
    // Send the old credentials, then invalidate this session even if the server is unreachable.
    const logout = this.accessToken
      ? this.request('POST', '/v1/auth/logout', undefined, true).catch(() => {})
      : undefined;
    this.network?.reset();
    this.session = {};
    await Promise.all([logout, this.writeRefreshToken(null)]);
  }

  me(): Promise<Me> {
    return this.authed<Me>('GET', '/v1/me');
  }

  locationCountries(): Promise<LocationCountry[]> {
    return this.authed<LocationCountry[]>('GET', '/v1/organizations/location-countries');
  }

  /** Task 350, "Załóż salon": a new company; the person becomes its owner. */
  createOrganization(body: { name: string; country?: string }): Promise<Organization> {
    return this.authed<Organization>('POST', '/v1/organizations', body);
  }

  /** The company behind the salons: its name, address and tax numbers go into the legal texts. */
  organization(orgId: string): Promise<Organization> {
    return this.authed<Organization>('GET', `/v1/organizations/${enc(orgId)}`);
  }

  /** The owner changes the company details (the server refuses everyone else). */
  updateOrganization(
    orgId: string,
    change: { name?: string; nip?: string; address?: string; registryNumber?: string },
  ): Promise<Organization> {
    return this.authed<Organization>('PATCH', `/v1/organizations/${enc(orgId)}`, change);
  }

  /** Task 350: the company's first salon (online booking off until terms and privacy are added). */
  createLocation(orgId: string, body: NewLocationBody): Promise<Location> {
    return this.authed<Location>('POST', `/v1/organizations/${enc(orgId)}/locations`, body);
  }

  /** Salons (locations) of the organization the person may open. */
  locations(orgId: string, signal?: AbortSignal): Promise<LocationList> {
    return this.authed<LocationList>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations`,
      undefined,
      signal,
    );
  }

  /** Task 131: one salon with everything the owner or a manager may change. */
  location(orgId: string, locationId: string, signal?: AbortSignal): Promise<Location> {
    return this.authed<Location>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}`,
      undefined,
      signal,
    );
  }

  /**
   * Task 366: the salon's public page as clients see it — only its time zone, weekly hours and
   * today's real hours (special days, vacations, salon-wide blocks), for "Klienci widzą teraz".
   */
  async publicHours(slug: string): Promise<PublicHours> {
    const page = await this.call<PublicHours>('GET', `/v1/public/locations/${enc(slug)}`);
    return {
      timezone: page.timezone,
      openingHours: page.openingHours,
      todayHours: page.todayHours,
    };
  }

  /** Task 324: Polish templates of the terms and the privacy policy with the salon's data; nothing is saved. */
  legalTemplates(orgId: string, locationId: string): Promise<LegalTemplates> {
    return this.authed<LegalTemplates>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/legal-templates`,
    );
  }

  async changeReminder(
    orgId: string,
    locationId: string,
    date: string,
    staffId: string,
    action: 'snooze' | 'unlock',
  ) {
    const path = `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reports/settlement/reminder`;
    await this.withSession(() => this.request('PUT', path, { date, staffId, action }, true));
  }

  settlement(
    orgId: string,
    locationId: string,
    date: string,
    shift?: Pick<Shift, 'id' | 'snapshot'>,
    signal?: AbortSignal,
  ) {
    const path = `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reports/settlement`;
    return shift
      ? this.authed<DaySettlement>('PUT', path, {
          date,
          staffId: shift.id,
          snapshot: shift.snapshot,
        })
      : this.authed<DaySettlement>('GET', path + '?date=' + enc(date), undefined, signal);
  }

  daySummary(orgId: string, locationId: string, date: string) {
    return this.authed<DaySummary>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reports/day-summary?date=${enc(date)}`,
    );
  }

  async saveDrinkPhoto(
    orgId: string,
    locationId: string,
    id: string,
    file: { blob: Blob; contentType: string } | null,
  ) {
    const path = `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/photos/drinks/${enc(id)}`;
    if (file)
      return (await this.authedUpload<SalonPhoto>('PUT', path, file.blob, file.contentType)).url;
    await this.remove(path);
    return null;
  }

  salonProfileSteps(org: string, loc: string) {
    return this.authed<SalonProfileSteps>('GET', photosPath(org, loc) + '/profile');
  }

  orderSalonPhotos(org: string, loc: string, ids: string[]) {
    return this.withSession(() =>
      this.request('PUT', photosPath(org, loc) + '/order', { ids }, true),
    );
  }

  saveServiceImage(org: string, loc: string, id: string, file: Upload | null) {
    const path = photosPath(org, loc) + '/services/' + enc(id);
    return file ? this.withSession(() => this.request('PUT', path, file, true)) : this.remove(path);
  }

  service(org: string, loc: string, id: string) {
    return this.authed<ServiceList[number]>(
      'GET',
      `/v1/organizations/${enc(org)}/locations/${enc(loc)}/services/${enc(id)}`,
    );
  }

  portfolio(org: string, loc: string, id: string) {
    return this.authed<PortfolioPhotos>('GET', photosPath(org, loc) + '/portfolio/' + enc(id));
  }

  /** N22: every specialist with their works, for "Zdjęcia" → "Specjaliści". */
  teamPortfolio(org: string, loc: string) {
    return this.authed<TeamPortfolio>('GET', photosPath(org, loc) + '/portfolio');
  }

  // ── N25: the work of a finished visit in InVib ──────

  invibStyles(locale: Locale) {
    return this.authed<InvibStyles>('GET', `/v1/public/invib/styles?locale=${locale}`);
  }

  visitInvib(org: string, loc: string, visit: string) {
    return this.authed<VisitInvibWork>('GET', visitInvibPath(org, loc, visit));
  }

  /** A draft until the client is asked; again = another photo. */
  saveInvibPhoto(org: string, loc: string, visit: string, file: Upload) {
    return this.authed<VisitInvibWork>('PUT', `${visitInvibPath(org, loc, visit)}/photo`, file);
  }

  /** "Przed"; null takes it out. */
  saveInvibBefore(org: string, loc: string, visit: string, file: Upload | null) {
    const path = `${visitInvibPath(org, loc, visit)}/before`;
    return this.authed<VisitInvibWork>(file ? 'PUT' : 'DELETE', path, file ?? undefined);
  }

  /** Asks the client once; the same request again sends nothing. */
  askInvib(org: string, loc: string, visit: string, body: { style: string; traits: string[] }) {
    return this.authed<VisitInvibWork>('POST', `${visitInvibPath(org, loc, visit)}/ask`, body);
  }

  invibSettings(org: string, loc: string) {
    return this.authed<{ review: boolean }>('GET', salonInvibPath(org, loc) + '/settings');
  }

  setInvibSettings(org: string, loc: string, review: boolean) {
    return this.authed<{ review: boolean }>('PUT', salonInvibPath(org, loc) + '/settings', {
      review,
    });
  }

  async approveInvib(org: string, loc: string, work: string): Promise<void> {
    const path = `${salonInvibPath(org, loc)}/works/${enc(work)}/approve`;
    await this.withSession(() => this.request('POST', path, undefined, true));
  }

  addWork(org: string, loc: string, id: string, caption: string, serviceId: string, file: Upload) {
    const path =
      photosPath(org, loc) +
      '/portfolio/' +
      enc(id) +
      '?' +
      new URLSearchParams({ caption, serviceId });
    return this.withSession(() => this.request('POST', path, file, true));
  }

  removeWork(org: string, loc: string, id: string, photoId: string) {
    return this.remove(photosPath(org, loc) + '/portfolio/' + enc(id) + '/' + enc(photoId));
  }

  /** Task 325: the salon's photos on the booking page, cover first. */
  salonPhotos(orgId: string, locationId: string): Promise<SalonPhoto[]> {
    return this.authed<SalonPhoto[]>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/photos`,
    );
  }

  /**
   * Task 337: a new photo of the salon (owner or manager), the picture itself as the body
   * (JPEG, PNG or WebP, at most 3 MB; at most 10 photos — 409 TOO_MANY_PHOTOS).
   */
  addSalonPhoto(
    orgId: string,
    locationId: string,
    photo: Blob,
    contentType: string,
  ): Promise<SalonPhoto> {
    return this.authedUpload<SalonPhoto>(
      'POST',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/photos`,
      photo,
      contentType,
    );
  }

  /** Task 339: the specialist's photo for clients (owner or manager); replaces the old one. */
  setStaffPhoto(
    orgId: string,
    locationId: string,
    staffId: string,
    photo: Blob,
    contentType: string,
  ): Promise<SalonPhoto> {
    return this.authedUpload<SalonPhoto>(
      'PUT',
      `${staffPath(orgId, locationId, staffId)}/photo`,
      photo,
      contentType,
    );
  }

  /** Task 339: removes the specialist's photo (clients see the initials again). */
  removeStaffPhoto(orgId: string, locationId: string, staffId: string): Promise<void> {
    return this.remove(`${staffPath(orgId, locationId, staffId)}/photo`);
  }

  /** Task 325: removes one photo of the salon at once (owner or manager). */
  removeSalonPhoto(orgId: string, locationId: string, photoId: string): Promise<void> {
    return this.remove(
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/photos/${enc(photoId)}`,
    );
  }

  /** Task 131: saves the salon's changes; `version` is the one read (someone else may have saved). */
  updateLocation(
    orgId: string,
    locationId: string,
    version: number,
    changes:
      | SalonChanges
      | MessagesChanges
      | ShippingSettings
      | ShopPolicyChange
      | { brandColor: BrandColor | null },
  ): Promise<Location> {
    return this.authed<Location>(
      'PATCH',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}`,
      { ...changes, version },
    );
  }

  notificationPreview(
    orgId: string,
    locationId: string,
    kind: NotificationKind,
    salonText?: string,
  ) {
    return this.authed<components['schemas']['NotificationPreview']>(
      'POST',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/notification-preview`,
      { kind, salonText },
    );
  }

  /** One day of the calendar; a specialist sees only what the server lets them see. */
  calendar(
    orgId: string,
    locationId: string,
    date: string,
    signal?: AbortSignal,
  ): Promise<Calendar> {
    const query = new URLSearchParams({ from: date, to: date }).toString();
    return this.authed<Calendar>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/calendar?${query}`,
      undefined,
      signal,
    );
  }

  /** Task 214: several days of the calendar at once (the "Tydzień" overview). */
  calendarRange(orgId: string, locationId: string, from: string, to: string): Promise<Calendar> {
    const query = new URLSearchParams({ from, to }).toString();
    return this.authed<Calendar>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/calendar?${query}`,
    );
  }

  /** What the signed-in person may do in this organization (role and permissions). */
  permissions(orgId: string, signal?: AbortSignal): Promise<PermissionCatalog> {
    return this.authed<PermissionCatalog>(
      'GET',
      `/v1/organizations/${enc(orgId)}/permissions`,
      undefined,
      signal,
    );
  }

  staffCalendarLink(
    orgId: string,
    locationId: string,
    staffId: string,
    change?: { otherStaffId: string; linked: boolean },
  ) {
    return this.authed<components['schemas']['StaffCalendarLink']>(
      change ? 'PUT' : 'GET',
      staffPath(orgId, locationId, staffId) + '/calendar-link',
      change,
    );
  }

  /** Specialists of the salon; `userId` links one of them to the signed-in person. */
  staff(orgId: string, locationId: string, signal?: AbortSignal): Promise<StaffList> {
    return this.authed<StaffList>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/staff`,
      undefined,
      signal,
    );
  }

  /**
   * Task 326: owner or manager — a specialist's profile (name, description, specialties, taking
   * clients). Send the version read; VERSION_CONFLICT when someone saved it meanwhile.
   */
  updateStaff(
    orgId: string,
    locationId: string,
    staffId: string,
    version: number,
    change: StaffChange,
  ): Promise<StaffList[number]> {
    return this.authed<StaffList[number]>('PATCH', staffPath(orgId, locationId, staffId), {
      ...change,
      version,
    });
  }

  /** Task 327: owner or manager — which services the specialist performs (replaces the list). */
  setStaffServices(
    orgId: string,
    locationId: string,
    staffId: string,
    serviceIds: string[],
  ): Promise<StaffList[number]> {
    return this.authed<StaffList[number]>(
      'PUT',
      `${staffPath(orgId, locationId, staffId)}/services`,
      { serviceIds },
    );
  }

  /**
   * Task 328: owner or manager — a new specialist profile (no account needed) with the services
   * they perform. Invited to the app later in "Zespół".
   */
  createStaff(
    orgId: string,
    locationId: string,
    body: { displayName: string; sortOrder: number; serviceIds: string[] },
    idempotencyKey?: string,
  ): Promise<StaffList[number]> {
    return this.withSession(() => {
      const init = this.requestInit('POST', body, true);
      if (idempotencyKey) init.headers = { ...init.headers, 'Idempotency-Key': idempotencyKey };
      return this.receive(
        `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/staff`,
        init,
        readJson<StaffList[number]>,
      );
    });
  }

  /** Task 329: owner or manager — every specialist once, first to last (as clients see them). */
  reorderStaff(orgId: string, locationId: string, staffIds: string[]): Promise<StaffList> {
    return this.authed<StaffList>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/staff/order`,
      { staffIds },
    );
  }

  linkMyProfile(orgId: string, locationId: string, staffId: string) {
    return this.authed<StaffList[number]>(
      'PUT',
      `${staffPath(orgId, locationId, staffId)}/link-me`,
    );
  }

  /**
   * Task 96: the languages a specialist speaks with clients — their own profile, or any
   * specialist's for an owner or manager (403 otherwise; the server checks).
   */
  setStaffLanguages(
    orgId: string,
    locationId: string,
    staffId: string,
    languages: StaffList[number]['languages'],
  ): Promise<StaffList[number]> {
    return this.authed<StaffList[number]>(
      'PUT',
      `${staffPath(orgId, locationId, staffId)}/languages`,
      { languages },
    );
  }

  /** A specialist's weekly hours and special days (location-local times). */
  workingHours(orgId: string, locationId: string, staffId: string): Promise<WorkingHours> {
    return this.authed<WorkingHours>(
      'GET',
      `${staffPath(orgId, locationId, staffId)}/working-hours`,
    );
  }

  /** Task 95, owner or manager only (the server checks): replaces the weekly hours. */
  setWorkingHours(
    orgId: string,
    locationId: string,
    staffId: string,
    days: { weekday: number; intervals: { start: string; end: string }[] }[],
    confirmHours?: string,
  ): Promise<WorkingHours> {
    return this.authed<WorkingHours>(
      'PUT',
      `${staffPath(orgId, locationId, staffId)}/working-hours`,
      { days, confirmHours },
    );
  }

  /** Task 335, owner or manager only: special hours for one date (location-local YYYY-MM-DD). */
  setSpecialDay(
    orgId: string,
    locationId: string,
    staffId: string,
    date: string,
    intervals: { start: string; end: string }[],
    confirmHours?: string,
  ): Promise<WorkingHours> {
    return this.authed<WorkingHours>(
      'PUT',
      `${staffPath(orgId, locationId, staffId)}/working-hours/overrides/${enc(date)}`,
      { intervals, confirmHours },
    );
  }

  /** Task 335, owner or manager only: the date gets the usual weekly hours back. */
  removeSpecialDay(
    orgId: string,
    locationId: string,
    staffId: string,
    date: string,
    confirmHours?: string,
  ): Promise<void> {
    return this.remove(
      `${staffPath(orgId, locationId, staffId)}/working-hours/overrides/${enc(date)}` +
        (confirmHours ? `?confirmHours=${enc(confirmHours)}` : ''),
    );
  }

  /** Current and future time off of a specialist. */
  timeOff(orgId: string, locationId: string, staffId: string): Promise<TimeOffList> {
    return this.authed<TimeOffList>('GET', `${staffPath(orgId, locationId, staffId)}/time-off`);
  }

  /**
   * Owner or manager only (the server checks): location-local 'YYYY-MM-DDTHH:mm'. With
   * `checkAppointments`: 409 APPOINTMENTS_IN_THE_WAY when visits are booked then.
   */
  addTimeOff(
    orgId: string,
    locationId: string,
    staffId: string,
    body: { start: string; end: string; note?: string; checkAppointments?: boolean },
    idempotencyKey?: string,
  ): Promise<TimeOff> {
    return this.withSession(() => {
      const init = this.requestInit('POST', body, true);
      if (idempotencyKey) init.headers = { ...init.headers, 'Idempotency-Key': idempotencyKey };
      return this.receive(
        `${staffPath(orgId, locationId, staffId)}/time-off`,
        init,
        readJson<TimeOff>,
      );
    });
  }

  removeTimeOff(orgId: string, locationId: string, staffId: string, id: string): Promise<void> {
    return this.remove(`${staffPath(orgId, locationId, staffId)}/time-off/${enc(id)}`);
  }

  rebookOffer(orgId: string, locationId: string, id: string): Promise<RebookOffer> {
    return this.authed<RebookOffer>(
      'GET',
      `${appointmentPath(orgId, locationId, id)}/rebook-offer`,
    );
  }

  sendRebookOffer(orgId: string, locationId: string, id: string): Promise<RebookOffer> {
    return this.authed<RebookOffer>(
      'POST',
      `${appointmentPath(orgId, locationId, id)}/rebook-offer`,
    );
  }

  /** One visit with its history; client contacts only when the person may see them. */
  appointment(orgId: string, locationId: string, id: string): Promise<AppointmentDetail> {
    return this.authed<AppointmentDetail>('GET', appointmentPath(orgId, locationId, id));
  }

  /** N09: "Ostatnio" — the server shows a colleague's visit only with the permissions for it. */
  lastVisit(orgId: string, locationId: string, id: string): Promise<LastVisit> {
    return this.authed<LastVisit>('GET', `${appointmentPath(orgId, locationId, id)}/last-visit`);
  }

  /** N06: the salon's note on a visit that took place; null clears it. */
  setVisitNote(org: string, loc: string, id: string, version: number, note: string | null) {
    const path = `${appointmentPath(org, loc, id)}/note`;
    return this.authed<AppointmentDetail>('PUT', path, { version, note });
  }

  resultPhotos(org: string, loc: string, id: string) {
    return this.authed<ResultPhotoList>('GET', `${appointmentPath(org, loc, id)}/result-photos`);
  }

  /** Only after the client agreed. The same picture sent again is not added twice. */
  addResultPhoto(org: string, loc: string, id: string, label: 'before' | 'after', file: Upload) {
    const path = `${appointmentPath(org, loc, id)}/result-photos?label=${label}&consent=true`;
    return this.authed<ResultPhotoList['items'][number]>('POST', path, file);
  }

  /** The client withdrew the consent: all photos of the visit are erased, no new ones are taken. */
  revokeResultPhotos(org: string, loc: string, id: string) {
    return this.remove(`${appointmentPath(org, loc, id)}/result-photos`);
  }

  clientPhotos(org: string, loc: string, customer: string) {
    const path = `/v1/organizations/${enc(org)}/locations/${enc(loc)}/customers/${enc(customer)}`;
    return this.authed<ClientPhotoList>('GET', path + '/result-photos');
  }

  /** Task 80b: the client's example photos for the visit (whoever may see the visit). */
  visitPhotos(orgId: string, locationId: string, id: string): Promise<VisitPhotoList> {
    return this.authed<VisitPhotoList>('GET', `${appointmentPath(orgId, locationId, id)}/photos`);
  }

  /** A picture link from the API ("/v1/…") as a full address for <Image>. */
  absoluteUrl(path: string): string {
    return /^https?:/.test(path) ? path : `${this.baseUrl.replace(/\/+$/, '')}${path}`;
  }

  /** "Came" (completed) or "did not come" (no_show). Send the version that was read. */
  setStatus(
    orgId: string,
    locationId: string,
    id: string,
    version: number,
    status: 'completed' | 'no_show',
  ): Promise<AppointmentDetail> {
    return this.authed<AppointmentDetail>(
      'POST',
      `${appointmentPath(orgId, locationId, id)}/status`,
      {
        version,
        status,
      },
    );
  }

  /** Task 161b: accept a visit that waits for the salon (cancellation guard). */
  approve(
    orgId: string,
    locationId: string,
    id: string,
    version: number,
  ): Promise<AppointmentDetail> {
    return this.authed<AppointmentDetail>(
      'POST',
      `${appointmentPath(orgId, locationId, id)}/approve`,
      { version },
    );
  }

  sellers(orgId: string, signal?: AbortSignal) {
    return this.authed<Seller[]>(
      'GET',
      `/v1/organizations/${enc(orgId)}/sellers`,
      undefined,
      signal,
    );
  }

  createSeller(orgId: string, locationId: string, name: string) {
    const path = `/v1/organizations/${enc(orgId)}/sellers`;
    return this.withSession(() => {
      const init = this.requestInit('POST', { name, locationIds: [locationId] }, true);
      return this.receive(
        path,
        { ...init, headers: { ...init.headers, 'Idempotency-Key': 'shop-' + locationId } },
        readJson<Seller>,
      );
    });
  }

  sellerProfile(orgId: string, id: string, signal?: AbortSignal) {
    return this.authed<SellerProfile>(
      'GET',
      `/v1/organizations/${enc(orgId)}/sellers/${enc(id)}/profile`,
      undefined,
      signal,
    );
  }

  submitSellerProfile(orgId: string, id: string, body: SubmitSellerProfile) {
    return this.authed<SellerProfile>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/sellers/${enc(id)}/profile`,
      body,
    );
  }

  /** Task 229: the tip the client left on a visit that took place (0 = none). */
  /** Task 396: the salon's products (everyone in the salon reads the list). */
  products(orgId: string, locationId: string, signal?: AbortSignal): Promise<ProductList> {
    return this.authed<ProductList>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/products`,
      undefined,
      signal,
    );
  }

  /** What can be sold over the counter; never with the purchase price. */
  async counterProducts(
    orgId: string,
    locationId: string,
    signal?: AbortSignal,
  ): Promise<CounterGoods> {
    const { products, salesTaxPercent } = await this.authed<
      components['schemas']['CounterProducts']
    >('GET', counterPath(orgId, locationId) + '/products', undefined, signal);
    return salesTaxPercent === undefined ? products : Object.assign(products, { salesTaxPercent });
  }

  /** The clients of today's visits; a specialist gets their own. */
  async counterClients(
    orgId: string,
    locationId: string,
    signal?: AbortSignal,
  ): Promise<CounterVisit[]> {
    const { visits } = await this.authed<{ visits: CounterVisit[] }>(
      'GET',
      counterPath(orgId, locationId) + '/clients',
      undefined,
      signal,
    );
    return visits;
  }

  counterVoucherBalance(org: string, loc: string, code: string, signal?: AbortSignal) {
    return this.authed<VisitVoucherBalance>(
      'GET',
      `${counterPath(org, loc)}/gift-voucher-balance/${enc(code)}`,
      undefined,
      signal,
    );
  }

  /** The same key never sells twice, so a sale without an answer is repeated with it. */
  sellOverCounter(
    orgId: string,
    locationId: string,
    body: CounterSaleBody,
    key: string,
  ): Promise<CounterSale> {
    return this.withSession(() => {
      const init = this.requestInit('POST', body, true);
      return this.receive(
        counterPath(orgId, locationId),
        { ...init, headers: { ...init.headers, 'Idempotency-Key': key } },
        readJson<CounterSale>,
      );
    });
  }

  cancelCounterSale(orgId: string, locationId: string, id: string): Promise<{ id: string }> {
    return this.authed<{ id: string }>(
      'POST',
      `${counterPath(orgId, locationId)}/${enc(id)}/cancel`,
    );
  }

  /**
   * Task 437: "CSV stanu magazynowego" — every product with its price, pieces in stock, "Kończy
   * się przy" and whether to order it, for the supplier. Owners and managers only.
   */
  stockCsv(
    orgId: string,
    locationId: string,
    locale: Locale,
    /** Task 464: only this supplier's products; null = all. */
    supplier: string | null = null,
    /** Task 470: only the products to order. */
    toOrder = false,
  ): Promise<CsvFile> {
    const query = new URLSearchParams({
      locale,
      ...(supplier ? { supplier } : {}),
      ...(toOrder ? { toOrder: 'true' } : {}),
    }).toString();
    return this.csvFile(
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/products/export.csv?${query}`,
      'stock.csv',
      locale,
    );
  }

  /** Task 397: adds a product to the salon's list (owners and managers). */
  addProduct(
    orgId: string,
    locationId: string,
    name: string,
    priceGrosze: number,
    /** Task 431: pieces in stock; null = not counted. */
    stockQuantity: number | null = null,
    /** Task 435: "Kończy się" at this many pieces or fewer; null = no warning. */
    lowStockAt: number | null = null,
    /** Task 448: "Cena zakupu"; null = not written. */
    purchasePriceGrosze: number | null = null,
    /** Task 464: "Dostawca"; null = not written. */
    supplier: string | null = null,
    /** Task 522: "Kod kreskowy"; null = not written. */
    barcode: string | null = null,
    /** Task Q3: "Pokaż klientom na stronie salonu" from the start. */
    inSalonShop = false,
  ): Promise<Product> {
    return this.authed<Product>(
      'POST',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/products`,
      {
        name,
        priceGrosze,
        stockQuantity,
        lowStockAt,
        purchasePriceGrosze,
        supplier,
        barcode,
        inSalonShop,
      },
    );
  }

  shopStock(org: string, loc: string, productId: string, change?: StockChange) {
    const path = `/v1/organizations/${enc(org)}/locations/${enc(loc)}/shop/stock/products/${enc(productId)}`;
    return this.authed<ShopStock>(change ? 'PATCH' : 'GET', path, change);
  }

  productForm(org: string, loc: string) {
    const path = `/v1/organizations/${enc(org)}/locations/${enc(loc)}/shop/catalog/form`;
    return {
      settings: (signal?: AbortSignal) =>
        this.authed<ProductFormSettings>('GET', path, undefined, signal),
      save: (body: ProductFormBody) =>
        this.authed<components['schemas']['SavedProductForm']>('POST', path, body),
      upload: (file: Blob, type: string) =>
        this.authedUpload<SalonPhoto>('POST', path + '/photos', file, type),
      preview: (id: string) =>
        this.authed<components['schemas']['StagedProductPhoto']>(
          'GET',
          path + '/photos/' + enc(id),
        ),
    };
  }

  /** Task Q3: "Wybierz z katalogu" — cards of the platform catalogue by words or EAN. */
  catalogSearch(
    orgId: string,
    locationId: string,
    q: string,
    signal?: AbortSignal,
  ): Promise<CatalogSearch> {
    return this.authed<CatalogSearch>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/shop/catalog?q=${enc(q)}&limit=20`,
      undefined,
      signal,
    );
  }

  /** Task Q3: one card of the catalogue. */
  catalogCard(
    orgId: string,
    locationId: string,
    cardId: string,
    signal?: AbortSignal,
  ): Promise<CatalogProduct> {
    return this.authed<CatalogProduct>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/shop/catalog/${enc(cardId)}`,
      undefined,
      signal,
    );
  }

  /** Task Q3: a new card in the catalogue, made from the salon's product (owners and managers). */
  createCatalogCard(
    orgId: string,
    locationId: string,
    card: { name: string; brand?: string | null; ean?: string | null; category?: string },
  ): Promise<CatalogProduct> {
    return this.authed<CatalogProduct>(
      'POST',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/shop/catalog`,
      card,
    );
  }

  productImport(orgId: string, locationId: string) {
    const path = `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/shop/integrations`;
    return {
      page: (page: number, signal: AbortSignal) =>
        this.authed<components['schemas']['BaseProducts']>(
          'GET',
          path + '/base/products?page=' + page,
          undefined,
          signal,
        ),
      preview: (file: Blob, type: string, signal: AbortSignal) =>
        this.authed<components['schemas']['ShopFeedPreview']>(
          'POST',
          path + '/feed',
          new Upload(file, type),
          signal,
        ),
      fromBase: (
        items: { externalId: string; inSalonShop: boolean; online: boolean }[],
        signal: AbortSignal,
      ) =>
        this.authed<components['schemas']['BaseImportResult']>(
          'POST',
          path + '/base/import',
          { items },
          signal,
        ),
      fromFile: (
        feedId: string,
        items: { key: string; inSalonShop: boolean; online: boolean }[],
        signal: AbortSignal,
      ) =>
        this.authed<components['schemas']['ShopFeedImportResult']>(
          'POST',
          path + '/feed/' + enc(feedId) + '/import',
          { items },
          signal,
        ),
    };
  }

  /** Task Q4: is Base connected, how many products came from it, the last renewal. */
  baseStatus(orgId: string, locationId: string): Promise<BaseIntegration> {
    return this.authed<BaseIntegration>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/shop/integrations/base`,
    );
  }

  /** Task Q4: "Synchronizuj teraz" — renew prices and stock of the products from Base now. */
  syncBase(orgId: string, locationId: string): Promise<BaseSyncRun> {
    return this.authed<BaseSyncRun>(
      'POST',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/shop/integrations/base/sync`,
    );
  }

  /** N67: who counts the goods, what waits for Base and which counts differ. */
  baseStock(orgId: string, locationId: string): Promise<BaseStock> {
    return this.authed<BaseStock>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/shop/integrations/base/stock`,
    );
  }

  baseStockMaster(
    orgId: string,
    locationId: string,
    master: BaseStock['master'],
  ): Promise<BaseStock> {
    return this.authed<BaseStock>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/shop/integrations/base/stock/master`,
      { master },
    );
  }

  resolveBaseStock(
    orgId: string,
    locationId: string,
    productId: string,
    choice: { use: 'base' | 'vibni'; vibni: number; base: number },
  ): Promise<BaseStock> {
    return this.authed<BaseStock>(
      'POST',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/shop/integrations/base/stock/${enc(productId)}/resolve`,
      choice,
    );
  }

  /**
   * Task 439: "Dostawa" — the pieces that arrived are added to the stock by the server in one
   * step (a product that did not count its pieces starts counting). Owners and managers.
   */
  restockProduct(
    orgId: string,
    locationId: string,
    productId: string,
    quantity: number,
    idempotencyKey?: string,
  ): Promise<Product> {
    return this.changeStock(orgId, locationId, productId, 'restock', { quantity }, idempotencyKey);
  }

  /** Task 445: "Odpis" — pieces used in the salon, damaged or lost. */
  writeOffProduct(
    orgId: string,
    locationId: string,
    productId: string,
    quantity: number,
    note?: string,
    idempotencyKey?: string,
  ): Promise<Product> {
    return this.changeStock(
      orgId,
      locationId,
      productId,
      'write-off',
      note ? { quantity, note } : { quantity },
      idempotencyKey,
    );
  }

  private changeStock(
    orgId: string,
    locationId: string,
    productId: string,
    action: 'restock' | 'write-off',
    body: { quantity: number; note?: string },
    idempotencyKey?: string,
  ): Promise<Product> {
    return this.withSession(() => {
      const init = this.requestInit('POST', body, true);
      if (idempotencyKey) init.headers = { ...init.headers, 'Idempotency-Key': idempotencyKey };
      return this.receive(
        `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/products/${enc(productId)}/${action}`,
        init,
        readJson<Product>,
      );
    });
  }

  /** N71 "Do pracy": pieces leave the shelf for work; `staffId` null = for everybody. */
  internalUse(
    orgId: string,
    locationId: string,
    productId: string,
    use: { quantity: number; staffId: string | null },
    idempotencyKey: string,
  ): Promise<InternalUseResult> {
    return this.withSession(() => {
      const init = this.requestInit('POST', use, true);
      init.headers = { ...init.headers, 'Idempotency-Key': idempotencyKey };
      return this.receive(
        `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/products/${enc(productId)}/internal-use`,
        init,
        readJson<InternalUseResult>,
      );
    });
  }

  /** N71: taken by mistake; the pieces come back once, however often it is asked. */
  cancelInternalUse(orgId: string, locationId: string, useId: string): Promise<InternalUseResult> {
    return this.authed<InternalUseResult>(
      'POST',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/products/internal-use/${enc(useId)}/cancel`,
    );
  }

  /** Task 458: "Inwentaryzacja" — the pieces counted on the shelf replace what was written. */
  stocktake(
    orgId: string,
    locationId: string,
    counts: { productId: string; quantity: number }[],
    idempotencyKey?: string,
  ): Promise<Stocktake> {
    return this.withSession(() => {
      const init = this.requestInit('POST', { counts }, true);
      if (idempotencyKey) init.headers = { ...init.headers, 'Idempotency-Key': idempotencyKey };
      return this.receive(
        `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/products/stocktake`,
        init,
        readJson<Stocktake>,
      );
    });
  }

  /** Task 477: "Przyjmij dostawę" — the pieces of the whole order added at once. */
  delivery(
    orgId: string,
    locationId: string,
    items: DeliveryItem[],
    idempotencyKey?: string,
    /** N73: the supplier, the currency with its rate and the transport, when written. */
    extra?: object,
  ): Promise<StockDelivery> {
    return this.withSession(() => {
      const init = this.requestInit('POST', { items, ...extra }, true);
      if (idempotencyKey) init.headers = { ...init.headers, 'Idempotency-Key': idempotencyKey };
      return this.receive(
        `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/products/delivery`,
        init,
        readJson<StockDelivery>,
      );
    });
  }

  /** N75: the order drafts and what is on the way. */
  stockOrders(orgId: string, locationId: string, signal?: AbortSignal): Promise<StockOrders> {
    return this.authed<StockOrders>('GET', stockOrdersPath(orgId, locationId), undefined, signal);
  }

  saveStockOrder(orgId: string, locationId: string, order: object): Promise<StockOrders> {
    return this.authed<StockOrders>('PUT', stockOrdersPath(orgId, locationId) + '/draft', order);
  }

  /** Only a mark: a person sent the order to the supplier. */
  stockOrderSent(
    orgId: string,
    locationId: string,
    orderId: string,
    version: number,
  ): Promise<StockOrders> {
    return this.authed<StockOrders>(
      'POST',
      `${stockOrdersPath(orgId, locationId)}/${enc(orderId)}/sent`,
      { version },
    );
  }

  closeStockOrder(orgId: string, locationId: string, orderId: string): Promise<StockOrders> {
    return this.authed<StockOrders>(
      'POST',
      `${stockOrdersPath(orgId, locationId)}/${enc(orderId)}/close`,
      {},
    );
  }

  /** N73: what one piece cost in the last deliveries with a price. */
  purchasePrices(orgId: string, locationId: string, productId: string): Promise<PurchasePrices> {
    return this.authed<PurchasePrices>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/products/${enc(productId)}/purchase-prices`,
    );
  }

  stockHistory(orgId: string, locationId: string, productId: string): Promise<StockHistory> {
    return this.authed<StockHistory>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/products/${enc(productId)}/stock-history`,
    );
  }

  /** Task 397: changes a product — name, price, or whether it is still sold. */
  updateProduct(
    orgId: string,
    locationId: string,
    productId: string,
    changes: {
      name?: string;
      priceGrosze?: number;
      active?: boolean;
      stockQuantity?: number | null;
      lowStockAt?: number | null;
      purchasePriceGrosze?: number | null;
      supplier?: string | null;
      barcode?: string | null;
      /** Task Q3: the card in the catalogue, and where clients see the product. */
      catalogProductId?: string | null;
      inSalonShop?: boolean;
      inMarketplace?: boolean;
    },
  ): Promise<Product> {
    return this.authed<Product>(
      'PATCH',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/products/${enc(productId)}`,
      changes,
    );
  }

  /** Task 397: removes a product from the list; its past sales stay in the reports. */
  removeProduct(orgId: string, locationId: string, productId: string): Promise<void> {
    return this.remove(
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/products/${enc(productId)}`,
    );
  }

  /** Task 396: products sold at the visit. */
  productSales(orgId: string, locationId: string, id: string): Promise<VisitProductSales> {
    return this.authed<VisitProductSales>(
      'GET',
      `${appointmentPath(orgId, locationId, id)}/products`,
    );
  }

  setUsedProduct(
    orgId: string,
    locationId: string,
    id: string,
    productId: string,
    used: boolean,
  ): Promise<VisitProductSales> {
    return this.authed(
      'PUT',
      `${appointmentPath(orgId, locationId, id)}/used-products/${enc(productId)}`,
      { used },
    );
  }

  /** Task 396: notes a product sold at a visit that took place. */
  addProductSale(
    orgId: string,
    locationId: string,
    id: string,
    productId: string,
    quantity = 1,
  ): Promise<VisitProductSales> {
    return this.authed<VisitProductSales>(
      'POST',
      `${appointmentPath(orgId, locationId, id)}/products`,
      { productId, quantity },
    );
  }

  shippingOrders(orgId: string, locationId: string, signal?: AbortSignal) {
    return this.authed<components['schemas']['ShippingOrders']>(
      'GET',
      shippingOrdersPath(orgId, locationId),
      undefined,
      signal,
    );
  }

  updateShippingOrder(orgId: string, locationId: string, orderId: string, action: ShippingAction) {
    return this.authed<ShippingOrder>(
      'POST',
      shippingOrdersPath(orgId, locationId) + '/' + enc(orderId) + '/status',
      action,
    );
  }

  /** N51: orders with a return or a complaint. Without the buyer's contacts. */
  orderReturns(orgId: string, locationId: string, signal?: AbortSignal) {
    return this.authed<{ orders: OrderReturns[] }>(
      'GET',
      shippingOrdersPath(orgId, locationId).replace(/orders$/, 'returns'),
      undefined,
      signal,
    );
  }

  /** The same decision again answers the same; another one is refused (409). */
  decideReturn(orgId: string, locationId: string, claim: OrderReturn, action: ReturnAction) {
    return this.authed<OrderReturn>(
      'POST',
      shippingOrdersPath(orgId, locationId) +
        `/${enc(claim.orderId)}/returns/${enc(claim.id)}/status`,
      action,
    );
  }

  /** A private photo of the buyer: only with the session, so an address alone shows nothing. */
  returnPhoto(
    orgId: string,
    locationId: string,
    claim: Pick<OrderReturn, 'id' | 'orderId'>,
    slot: number,
    signal?: AbortSignal,
  ): Promise<Blob> {
    const path =
      shippingOrdersPath(orgId, locationId) +
      `/${enc(claim.orderId)}/returns/${enc(claim.id)}/photos/${slot}`;
    return this.withSession(
      () =>
        this.receive(
          path,
          this.requestInit('GET', undefined, true, this.requestLocale, signal),
          (response) => response.blob(),
        ),
      signal,
    );
  }

  shopOrders(
    orgId: string,
    locationId: string,
    status: 'open' | 'done',
    signal?: AbortSignal,
  ): Promise<ShopOrders> {
    return this.authed<ShopOrders>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/shop/reservations?status=${status}`,
      undefined,
      signal,
    );
  }

  /** Task Q3 (screen D): products the client put aside for this visit ("Do wydania klientowi"). */
  visitReservations(
    orgId: string,
    locationId: string,
    id: string,
    signal?: AbortSignal,
  ): Promise<VisitReservations> {
    return this.authed<VisitReservations>(
      'GET',
      `${appointmentPath(orgId, locationId, id)}/reservations`,
      undefined,
      signal,
    );
  }

  /** Task Q3 (screen D): "Wydaj i dolicz" (the usual sale at the visit) or "Anuluj rezerwację". */
  reservationAction(
    orgId: string,
    locationId: string,
    id: string,
    reservationId: string,
    action: 'hand-over' | 'cancel',
  ): Promise<VisitReservations> {
    return this.authed<VisitReservations>(
      'POST',
      `${appointmentPath(orgId, locationId, id)}/reservations/${enc(reservationId)}/${action}`,
    );
  }

  /** Task 396: removes a product noted by mistake. */
  removeProductSale(
    orgId: string,
    locationId: string,
    id: string,
    saleId: string,
  ): Promise<VisitProductSales> {
    return this.authed<VisitProductSales>(
      'DELETE',
      `${appointmentPath(orgId, locationId, id)}/products/${enc(saleId)}`,
    );
  }

  setTip(
    orgId: string,
    locationId: string,
    id: string,
    version: number,
    tipGrosze: number,
  ): Promise<AppointmentDetail> {
    return this.authed<AppointmentDetail>('PUT', `${appointmentPath(orgId, locationId, id)}/tip`, {
      version,
      tipGrosze,
    });
  }

  /** Changes no amount, so a finished shift stays finished. */
  setPaymentNote(
    orgId: string,
    locationId: string,
    id: string,
    paymentNote: string | null,
  ): Promise<AppointmentDetail> {
    return this.authed<AppointmentDetail>(
      'PUT',
      `${appointmentPath(orgId, locationId, id)}/payment-note`,
      { paymentNote },
    );
  }

  /** Task 492: the salon's gift vouchers, newest first (owners and managers). */
  giftVouchers(orgId: string, locationId: string): Promise<GiftVoucherList> {
    return this.authed<GiftVoucherList>('GET', voucherPath(orgId, locationId));
  }

  /** Task 495: "CSV bonów" — every voucher for the accountant (owners and managers). */
  giftVouchersCsv(orgId: string, locationId: string, locale: Locale): Promise<CsvFile> {
    return this.csvFile(
      `${voucherPath(orgId, locationId)}/export.csv?${new URLSearchParams({ locale }).toString()}`,
      'vouchers.csv',
      locale,
    );
  }

  /** Task 535: "CSV płatności bonami" — every payment with the salon's vouchers (owners and managers). */
  giftVoucherUsesCsv(orgId: string, locationId: string, locale: Locale): Promise<CsvFile> {
    return this.csvFile(
      `${voucherPath(orgId, locationId)}/uses.csv?${new URLSearchParams({ locale }).toString()}`,
      'voucher-payments.csv',
      locale,
    );
  }

  /** Task 492: "Nowy bon" — sold at the salon's till; the server makes the code. */
  sellGiftVoucher(
    orgId: string,
    locationId: string,
    body: {
      amountGrosze: number;
      validUntil: string | null;
      recipient: string | null;
      note: string | null;
      /** Task 547: how the client paid for it; cash goes into the till of the day. */
      paymentMethod?: NonNullable<GiftVoucher['paymentMethod']>;
    },
    idempotencyKey?: string,
  ): Promise<GiftVoucher> {
    return this.withSession(() => {
      const init = this.requestInit('POST', body, true);
      if (idempotencyKey) init.headers = { ...init.headers, 'Idempotency-Key': idempotencyKey };
      return this.receive(voucherPath(orgId, locationId), init, readJson<GiftVoucher>);
    });
  }

  /** Task 492: "Sprawdź bon" — everyone in the salon, by the code the client shows. */
  giftVoucherByCode(
    orgId: string,
    locationId: string,
    code: string,
    signal?: AbortSignal,
  ): Promise<GiftVoucherDetails> {
    return this.authed<GiftVoucherDetails>(
      'GET',
      `${voucherPath(orgId, locationId)}/code/${encodeURIComponent(code.trim())}`,
      undefined,
      signal,
    );
  }

  /** Task 503: one voucher from the list, with its payments ("Pokaż"). */
  giftVoucher(
    orgId: string,
    locationId: string,
    voucherId: string,
    signal?: AbortSignal,
  ): Promise<GiftVoucherDetails> {
    return this.authed<GiftVoucherDetails>(
      'GET',
      `${voucherPath(orgId, locationId)}/${enc(voucherId)}`,
      undefined,
      signal,
    );
  }

  /** Task 492: "Zapłać bonem" — part or all of what is left (409 VOUCHER_… otherwise). */
  redeemGiftVoucher(
    orgId: string,
    locationId: string,
    voucherId: string,
    amountGrosze: number,
    note: string,
    /** Task 542: the visit it pays for ("Zapłać bonem" in the visit card). */
    appointmentId?: string,
    idempotencyKey?: string,
  ): Promise<GiftVoucherDetails> {
    return this.withSession(() => {
      const init = this.requestInit(
        'POST',
        {
          amountGrosze,
          ...(note.trim() ? { note: note.trim().slice(0, 120) } : {}),
          ...(appointmentId ? { appointmentId } : {}),
        },
        true,
      );
      if (idempotencyKey) init.headers = { ...init.headers, 'Idempotency-Key': idempotencyKey };
      return this.receive(
        `${voucherPath(orgId, locationId)}/${enc(voucherId)}/redeem`,
        init,
        readJson<GiftVoucherDetails>,
      );
    });
  }

  /** Task 542: what was paid with gift vouchers for the visit (whoever sees it). */
  visitVoucherPayments(
    orgId: string,
    locationId: string,
    appointmentId: string,
  ): Promise<VisitVoucherPayments> {
    return this.authed<VisitVoucherPayments>(
      'GET',
      `${appointmentPath(orgId, locationId, appointmentId)}/gift-voucher-payments`,
    );
  }

  /**
   * Task 532: "Cofnij płatność" — a payment noted by mistake; the amount goes back to the voucher
   * (owners and managers; 409 VOUCHER_CANCELLED).
   */
  undoGiftVoucherUse(
    orgId: string,
    locationId: string,
    voucherId: string,
    useId: string,
  ): Promise<GiftVoucherDetails> {
    return this.authed<GiftVoucherDetails>(
      'POST',
      `${voucherPath(orgId, locationId)}/${enc(voucherId)}/uses/${enc(useId)}/undo`,
    );
  }

  /** USA: the whole small rest in cash, out of today's till; owners and managers. */
  cashOutGiftVoucher(
    orgId: string,
    locationId: string,
    voucherId: string,
    amountGrosze: number,
    idempotencyKey: string,
  ): Promise<GiftVoucherDetails> {
    return this.withSession(() => {
      const init = this.requestInit('POST', { amountGrosze }, true);
      init.headers = { ...init.headers, 'Idempotency-Key': idempotencyKey };
      return this.receive(
        `${voucherPath(orgId, locationId)}/${enc(voucherId)}/cash-out`,
        init,
        readJson<GiftVoucherDetails>,
      );
    });
  }

  /** Gift vouchers ordered in the client app that wait for payment, newest first. */
  voucherOrders(orgId: string, locationId: string): Promise<GiftVoucherOrderList> {
    return this.authed<GiftVoucherOrderList>('GET', voucherOrdersPath(orgId, locationId));
  }

  /** The client paid at the till: the voucher starts to work (409 VOUCHER_ORDER_… when closed). */
  payVoucherOrder(
    orgId: string,
    locationId: string,
    orderId: string,
    paymentMethod: 'cash' | 'card' | 'blik',
    idempotencyKey: string,
  ): Promise<GiftVoucherOrder> {
    return this.withSession(() => {
      const init = this.requestInit('POST', { paymentMethod }, true);
      init.headers = { ...init.headers, 'Idempotency-Key': idempotencyKey };
      return this.receive(
        `${voucherOrdersPath(orgId, locationId)}/${enc(orderId)}/pay`,
        init,
        readJson<GiftVoucherOrder>,
      );
    });
  }

  /** "Sprzedawaj w aplikacji": read by owners and managers, changed by the owner. */
  voucherSettings(orgId: string, locationId: string): Promise<GiftVoucherSettings> {
    return this.authed<GiftVoucherSettings>('GET', voucherSettingsPath(orgId, locationId));
  }

  saveVoucherSettings(
    orgId: string,
    locationId: string,
    body: GiftVoucherSettings,
  ): Promise<GiftVoucherSettings> {
    return this.authed<GiftVoucherSettings>('PUT', voucherSettingsPath(orgId, locationId), body);
  }

  /**
   * Task 500: "Zmień bon" — the last day (null = no end), who it is for and the note; not the
   * amount (owners and managers; 400 VOUCHER_DATE_PAST, 409 VOUCHER_CANCELLED).
   */
  updateGiftVoucher(
    orgId: string,
    locationId: string,
    voucherId: string,
    body: {
      /** Left out in the USA, where a voucher has no end. */
      validUntil?: string | null;
      recipient: string | null;
      note: string | null;
      /** Task 550: how the client paid for it; null — not given. */
      paymentMethod?: GiftVoucher['paymentMethod'];
    },
  ): Promise<GiftVoucher> {
    return this.authed<GiftVoucher>(
      'PATCH',
      `${voucherPath(orgId, locationId)}/${enc(voucherId)}`,
      body,
    );
  }

  /** Task 492: cancels a voucher sold by mistake (owners and managers). */
  cancelGiftVoucher(orgId: string, locationId: string, voucherId: string): Promise<GiftVoucher> {
    return this.authed<GiftVoucher>(
      'POST',
      `${voucherPath(orgId, locationId)}/${enc(voucherId)}/cancel`,
    );
  }

  /**
   * Task 343: the client's coupons on a visit that is not paid yet — what is used, the other unused
   * coupons with what each would take off (or why not), and the tier discount. Whoever may
   * change the visit (the server checks).
   */
  visitCoupons(orgId: string, locationId: string, id: string): Promise<VisitCoupons> {
    return this.authed<VisitCoupons>('GET', `${appointmentPath(orgId, locationId, id)}/coupons`);
  }

  /** Uses a coupon from the list, or the code the client shows; the salon's rules → 409 COUPON_…. */
  applyVisitCoupon(
    orgId: string,
    locationId: string,
    id: string,
    version: number,
    coupon: { couponId: string } | { code: string },
  ): Promise<AppointmentDetail> {
    return this.authed<AppointmentDetail>(
      'POST',
      `${appointmentPath(orgId, locationId, id)}/coupons`,
      { version, ...coupon },
    );
  }

  /** Takes a coupon off; the client can use it again. */
  removeVisitCoupon(
    orgId: string,
    locationId: string,
    id: string,
    version: number,
    couponId: string,
  ): Promise<AppointmentDetail> {
    return this.authed<AppointmentDetail>(
      'POST',
      `${appointmentPath(orgId, locationId, id)}/coupons/${enc(couponId)}/remove`,
      { version },
    );
  }

  /** Task 343: the client's tier discount on the visit (on) or off again. */
  setTierDiscount(
    orgId: string,
    locationId: string,
    id: string,
    version: number,
    on: boolean,
  ): Promise<AppointmentDetail> {
    return this.authed<AppointmentDetail>(
      'POST',
      `${appointmentPath(orgId, locationId, id)}/tier-discount${on ? '' : '/remove'}`,
      { version },
    );
  }

  checkout(
    org: string,
    loc: string,
    id: string,
    version: number,
    checkout: Checkout,
    /** Only for the staff; undefined leaves the note as it is. */
    paymentNote?: string | null,
  ) {
    return this.withSession(() => {
      const init = this.requestInit(
        'POST',
        { version, paid: true, checkout, ...(paymentNote !== undefined && { paymentNote }) },
        true,
      );
      // A visit read once is settled once: a repeated tap gets the first answer.
      init.headers = { ...init.headers, 'Idempotency-Key': `checkout-${id}-${version}` };
      return this.receive(
        appointmentPath(org, loc, id) + '/payment',
        init,
        readJson<AppointmentDetail>,
      );
    });
  }

  visitVoucherBalance(org: string, loc: string, id: string, code: string, signal?: AbortSignal) {
    return this.authed<VisitVoucherBalance>(
      'GET',
      `${appointmentPath(org, loc, id)}/gift-voucher-balance/${enc(code)}`,
      undefined,
      signal,
    );
  }

  /** Paid (earns loyalty stamps or points) or not paid (a refund takes them back). */
  setPaid(
    orgId: string,
    locationId: string,
    id: string,
    version: number,
    paid: boolean,
    /** Task 227: how the client paid; on a paid visit another method only changes it. */
    method?: PaymentMethod | null,
    bonusGrosze?: number,
    paymentNote?: string | null,
    /** USA: what the client pays with sales tax, without the tip. */
    dueGrosze?: number,
    refundReason?: string,
  ): Promise<AppointmentDetail> {
    return this.authed<AppointmentDetail>(
      'POST',
      `${appointmentPath(orgId, locationId, id)}/payment`,
      paymentBody(version, paid, method, bonusGrosze, paymentNote, dueGrosze, refundReason),
    );
  }

  /** New, moved and cancelled visits for this person, newest first (every salon they belong to). */
  notifications(
    limit = 50,
    signal?: AbortSignal,
    filter?: { organizationId?: string; locationId?: string },
  ): Promise<NotificationList> {
    const query = new URLSearchParams();
    if (filter?.organizationId !== undefined) query.set('organizationId', filter.organizationId);
    if (filter?.locationId !== undefined) query.set('locationId', filter.locationId);
    const suffix = query.toString();
    return this.authed<NotificationList>(
      'GET',
      `/v1/me/notifications?limit=${limit}${suffix ? '&' + suffix : ''}`,
      undefined,
      signal,
    );
  }

  /** Visits this person was reminded of that are still not closed, in one salon. */
  openVisits(locationId: string, limit: number, signal?: AbortSignal): Promise<OpenVisits> {
    const query = new URLSearchParams({ locationId, limit: String(limit) });
    return this.authed<OpenVisits>(
      'GET',
      `/v1/me/notifications/open-visits?${query}`,
      undefined,
      signal,
    );
  }

  /** The number on the bell. */
  unreadNotifications(filter?: {
    organizationId?: string;
    locationId?: string;
  }): Promise<{ unread: number }> {
    const query = new URLSearchParams();
    if (filter?.organizationId !== undefined) query.set('organizationId', filter.organizationId);
    if (filter?.locationId !== undefined) query.set('locationId', filter.locationId);
    const suffix = query.toString();
    return this.authed<{ unread: number }>(
      'GET',
      `/v1/me/notifications/unread-count${suffix ? '?' + suffix : ''}`,
    );
  }

  /** Mark some notifications, or all of them, as read. */
  markNotificationsRead(which: { ids: string[] } | { all: true }): Promise<{ updated: number }> {
    return this.authed<{ updated: number }>('POST', '/v1/me/notifications/read', which);
  }

  /** Blocked time of one day (a specialist gets what the server lets them see). */
  timeBlocks(orgId: string, locationId: string, date: string): Promise<TimeBlockList> {
    const query = new URLSearchParams({ from: date, to: date }).toString();
    return this.authed<TimeBlockList>('GET', `${blocksPath(orgId, locationId)}?${query}`);
  }

  /**
   * Blocks time of one specialist or (staffId null) the whole salon; ISO times with offset.
   * 409 APPOINTMENTS_IN_THE_WAY when visits are booked then, unless `allowAppointments`.
   */
  addTimeBlock(
    orgId: string,
    locationId: string,
    body: {
      staffId: string | null;
      start: string;
      end: string;
      reason?: string;
      allowAppointments?: boolean;
    },
    idempotencyKey?: string,
  ): Promise<TimeBlock> {
    return this.withSession(() => {
      const init = this.requestInit('POST', body, true);
      if (idempotencyKey) init.headers = { ...init.headers, 'Idempotency-Key': idempotencyKey };
      return this.receive(blocksPath(orgId, locationId), init, readJson<TimeBlock>);
    });
  }

  /**
   * Task 342: the same time every week for `weeks` weeks (2–26). Days with visits in the way are
   * left free and listed in `skippedDates` (location-local dates).
   */
  addTimeBlockSeries(
    orgId: string,
    locationId: string,
    body: {
      staffId: string | null;
      start: string;
      end: string;
      reason?: string;
      weeks: number;
      allowAppointments?: boolean;
    },
    idempotencyKey?: string,
  ): Promise<TimeBlockSeries> {
    return this.withSession(() => {
      const init = this.requestInit('POST', body, true);
      if (idempotencyKey) init.headers = { ...init.headers, 'Idempotency-Key': idempotencyKey };
      return this.receive(
        `${blocksPath(orgId, locationId)}/series`,
        init,
        readJson<TimeBlockSeries>,
      );
    });
  }

  /** Task 342: "Usuń całą serię" — every block made together as "every week". */
  removeTimeBlockSeries(orgId: string, locationId: string, seriesId: string): Promise<void> {
    return this.remove(`${blocksPath(orgId, locationId)}/series/${enc(seriesId)}`);
  }

  removeTimeBlock(orgId: string, locationId: string, id: string): Promise<void> {
    return this.remove(`${blocksPath(orgId, locationId)}/${enc(id)}`);
  }

  /** Owner only (the server checks): the change log, newest first; `before` = the page's `next`. */
  auditLog(orgId: string, before?: string, limit = 50, signal?: AbortSignal): Promise<AuditLog> {
    const query = new URLSearchParams({ limit: String(limit) });
    if (before) query.set('before', before);
    return this.authed<AuditLog>(
      'GET',
      `/v1/organizations/${enc(orgId)}/audit-log?${query}`,
      undefined,
      signal,
    );
  }

  /**
   * Task 201: reviews of the salon, newest first, 20 at a time; `before` = the last one shown.
   * A specialist without "all appointments" gets only reviews of their own visits (the server checks).
   */
  reviews(
    orgId: string,
    locationId: string,
    filter: {
      before?: string;
      /** Task 383: only the reviews of this specialist. */
      staffId?: string;
      /** Task 420: only the reviews of visits for this service. */
      serviceId?: string;
      /** Task 381: only the reviews with this many stars. */
      rating?: number;
      /** Task 382: only the reviews without the salon's answer. */
      unanswered?: boolean;
    } = {},
    signal?: AbortSignal,
  ): Promise<SalonReviews> {
    const params = new URLSearchParams();
    if (filter.before) params.set('before', filter.before);
    if (filter.staffId) params.set('staffId', filter.staffId);
    if (filter.serviceId) params.set('serviceId', filter.serviceId);
    if (filter.rating) params.set('rating', String(filter.rating));
    if (filter.unanswered) params.set('unanswered', 'true');
    const query = params.toString() ? `?${params.toString()}` : '';
    return this.authed<SalonReviews>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reviews${query}`,
      undefined,
      signal,
    );
  }

  /** Task 341, owner or manager only (the server checks): whether and when clients are asked. */
  reviewSettings(orgId: string, locationId: string, signal?: AbortSignal): Promise<ReviewSettings> {
    return this.authed<ReviewSettings>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/review-settings`,
      undefined,
      signal,
    );
  }

  /** Saves with the version read (0 = never saved); 409 VERSION_CONFLICT when changed meanwhile. */
  saveReviewSettings(
    orgId: string,
    locationId: string,
    settings: ReviewSettings,
  ): Promise<ReviewSettings> {
    return this.authed<ReviewSettings>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/review-settings`,
      { version: settings.version, enabled: settings.enabled, requestHours: settings.requestHours },
    );
  }

  /** N97: asks the platform to look at a review (owner or manager — the server checks). */
  async reportReview(
    orgId: string,
    locationId: string,
    body: { reviewId: string; reason: ReportReason; text?: string },
  ): Promise<void> {
    const path = `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reports`;
    // The answer is empty.
    await this.withSession(() => this.request('POST', path, body, true));
  }

  /** Task 211: the salon's public answer under a review (owner or manager — the server checks). */
  replyToReview(
    orgId: string,
    locationId: string,
    reviewId: string,
    text: string,
    version?: { expectedRepliedAt?: string | null; expectedUpdatedAt?: string },
  ): Promise<SalonReviews['items'][number]> {
    return this.authed<SalonReviews['items'][number]>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reviews/${enc(reviewId)}/reply`,
      {
        text,
        expectedRepliedAt: version?.expectedRepliedAt,
        expectedUpdatedAt: version?.expectedUpdatedAt,
      },
    );
  }

  removeReviewReply(
    orgId: string,
    locationId: string,
    reviewId: string,
    version?: { expectedRepliedAt?: string; expectedUpdatedAt?: string },
  ): Promise<SalonReviews['items'][number]> {
    const query = new URLSearchParams();
    if (version?.expectedRepliedAt) query.set('expectedRepliedAt', version.expectedRepliedAt);
    if (version?.expectedUpdatedAt) query.set('expectedUpdatedAt', version.expectedUpdatedAt);
    const suffix = query.toString();
    return this.authed<SalonReviews['items'][number]>(
      'DELETE',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reviews/${enc(reviewId)}/reply${suffix ? '?' + suffix : ''}`,
    );
  }

  /** Owner or manager only (the server checks): people with access and their roles. */
  members(orgId: string): Promise<MemberList> {
    return this.authed<MemberList>('GET', `/v1/organizations/${enc(orgId)}/members`);
  }

  /** Owner or manager only: invitations of the last 30 days (pending ones can be cancelled). */
  invitations(orgId: string): Promise<InvitationList> {
    return this.authed<InvitationList>('GET', `/v1/organizations/${enc(orgId)}/invitations`);
  }

  /**
   * Gives access by email (and phone): the person signs in with a code, no password.
   * 409 ALREADY_MEMBER / STAFF_ALREADY_LINKED; a manager may invite only specialists (403).
   */
  invite(orgId: string, body: NewInvitation): Promise<Invitation> {
    return this.authed<Invitation>('POST', `/v1/organizations/${enc(orgId)}/invitations`, body);
  }

  /** The invitation link stops working. */
  cancelInvitation(orgId: string, id: string): Promise<void> {
    return this.remove(`/v1/organizations/${enc(orgId)}/invitations/${enc(id)}`);
  }

  /** Task 331: owner or manager — categories of specialists ("Senior") and their rights. */
  staffCategories(orgId: string): Promise<StaffCategoryList> {
    return this.authed<StaffCategoryList>(
      'GET',
      `/v1/organizations/${enc(orgId)}/staff-categories`,
    );
  }

  /** Task 331: owner only — a new category; missing permissions mean "the default". */
  createStaffCategory(
    orgId: string,
    body: { name: string; permissions: PermissionMap },
  ): Promise<StaffCategoryList[number]> {
    return this.authed<StaffCategoryList[number]>(
      'POST',
      `/v1/organizations/${enc(orgId)}/staff-categories`,
      body,
    );
  }

  /** Task 331: owner only — rename or change the rights (the whole map); send the version read. */
  updateStaffCategory(
    orgId: string,
    id: string,
    version: number,
    change: { name?: string; permissions?: PermissionMap },
  ): Promise<StaffCategoryList[number]> {
    return this.authed<StaffCategoryList[number]>(
      'PATCH',
      `/v1/organizations/${enc(orgId)}/staff-categories/${enc(id)}`,
      { ...change, version },
    );
  }

  /** Task 331: owner only — its people fall back to the default rights. */
  deleteStaffCategory(orgId: string, id: string): Promise<void> {
    return this.remove(`/v1/organizations/${enc(orgId)}/staff-categories/${enc(id)}`);
  }

  /**
   * Task 330: owner only — a specialist's category and personal exceptions (the whole map; a
   * missing key = as in the category). Works on their next request, without signing in again.
   * `access`: Specjalista / Specjalista Pro / Recepcja; left out = unchanged.
   */
  setMemberPermissions(
    orgId: string,
    membershipId: string,
    body: {
      version: number;
      access?: 'specialist' | 'specialist_pro' | 'reception';
      staffCategoryId: string | null;
      overrides: MemberList[number]['overrides'];
    },
  ): Promise<MemberList[number]> {
    return this.authed<MemberList[number]>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/members/${enc(membershipId)}/permissions`,
      body,
    );
  }

  /** Owner only: access ends at once; the profile and visits stay in the calendar. */
  removeMember(orgId: string, membershipId: string): Promise<void> {
    return this.remove(`/v1/organizations/${enc(orgId)}/members/${enc(membershipId)}`);
  }

  /** Owner or manager only (the server checks): clients by name, phone, email or tag. */
  /** Task 140: `inactiveDays` — only clients who came before but not in that many days. */
  customers(
    orgId: string,
    search: string,
    limit = 50,
    inactiveDays = 0,
    tag = '',
    birthdayDays = 0,
    consented = false,
    newDays = 0,
    overdue = false,
    noShows = false,
    once = false,
    offset = 0,
    sort: ClientSort = 'name',
    signal?: AbortSignal,
  ): Promise<CustomerList> {
    const query = new URLSearchParams({ limit: String(limit) });
    setClientFilters(query, {
      search,
      inactiveDays,
      tag,
      birthdayDays,
      consented,
      newDays,
      overdue,
      noShows,
      once,
    });
    // Task 277: the next page of the same list ("Pokaż więcej klientów").
    if (offset) query.set('offset', String(offset));
    // Task 279: the latest visit first or the most visits first (A–Z is the default);
    // task 281: the nearest booked visit first.
    if (sort !== 'name') query.set('sort', sort);
    return this.authed<CustomerList>(
      'GET',
      `/v1/organizations/${enc(orgId)}/customers?${query.toString()}`,
      undefined,
      signal,
    );
  }

  /** Task 224: the salon's client labels with how many clients have each (owner, manager). */
  customerTags(orgId: string, signal?: AbortSignal): Promise<CustomerTags> {
    return this.authed<CustomerTags>(
      'GET',
      `/v1/organizations/${enc(orgId)}/customers/tags`,
      undefined,
      signal,
    );
  }

  /** Task 273: the numbers next to the client list's quick filters (owner, manager). */
  customerSegments(orgId: string, signal?: AbortSignal): Promise<CustomerSegments> {
    return this.authed<CustomerSegments>(
      'GET',
      `/v1/organizations/${enc(orgId)}/customers/segments`,
      undefined,
      signal,
    );
  }

  mergePreview(orgId: string, id: string, signal: AbortSignal) {
    return this.authed<MergePreview>('GET', customerPath(orgId, id) + '/merge', undefined, signal);
  }

  mergeCards(orgId: string, id: string, confirmation: MergePair['confirmation']) {
    return this.authed<components['schemas']['CustomerMergeResult']>(
      'POST',
      customerPath(orgId, id) + '/merge',
      confirmation,
    );
  }

  /** One client card; a specialist gets only their own clients, contacts and notes by permission. */
  customer(orgId: string, id: string, signal?: AbortSignal): Promise<CustomerDetail> {
    return this.authed<CustomerDetail>('GET', customerPath(orgId, id), undefined, signal);
  }

  /**
   * Task 332: owner or manager — a new client card. 409 CUSTOMER_PHONE_EXISTS (send
   * `allowDuplicatePhone` to add anyway) or CUSTOMER_EMAIL_EXISTS, with the existing card's id.
   */
  createCustomer(
    orgId: string,
    body: NewCustomer,
    idempotencyKey?: string,
  ): Promise<CustomerDetail> {
    return this.withSession(() => {
      const init = this.requestInit('POST', body, true);
      if (idempotencyKey) init.headers = { ...init.headers, 'Idempotency-Key': idempotencyKey };
      return this.receive(
        `/v1/organizations/${enc(orgId)}/customers`,
        init,
        readJson<CustomerDetail>,
      );
    });
  }

  /** Task 333: owner or manager — the client's name, phone, email and language (only what changed). */
  updateCustomerContacts(
    orgId: string,
    id: string,
    version: number,
    change: ContactsChange,
  ): Promise<CustomerDetail> {
    return this.authed<CustomerDetail>('PATCH', customerPath(orgId, id), { ...change, version });
  }

  /** Task 334: owner only — everything kept about the client (GDPR access request). */
  exportCustomer(orgId: string, id: string): Promise<CustomerExport> {
    return this.authed<CustomerExport>('GET', `${customerPath(orgId, id)}/export`);
  }

  /**
   * Task 334: owner only — erase the client's personal data; visits stay without them.
   * 409 CUSTOMER_HAS_UPCOMING_VISITS (details: upcoming = how many), CUSTOMER_ANONYMIZED.
   */
  anonymizeCustomer(orgId: string, id: string, version: number): Promise<AnonymizedCustomer> {
    return this.authed<AnonymizedCustomer>('POST', `${customerPath(orgId, id)}/anonymize`, {
      version,
    });
  }

  /** The client's note and tags (a specialist needs the permission). Send the version that was read. */
  updateCustomerNotes(
    orgId: string,
    id: string,
    version: number,
    note: string | null,
    tags: string[],
  ): Promise<CustomerDetail> {
    return this.authed<CustomerDetail>('PATCH', customerPath(orgId, id), { version, note, tags });
  }

  /** Task 241: owner or manager (the server checks) — "MM-DD" without a year, or null to remove. */
  updateCustomerBirthday(
    orgId: string,
    id: string,
    version: number,
    birthday: string | null,
  ): Promise<CustomerDetail> {
    return this.authed<CustomerDetail>('PATCH', customerPath(orgId, id), { version, birthday });
  }

  /** Owner or manager only (the server checks): the client's stamps or points, tier and coupons. */
  loyaltyAccount(orgId: string, customerId: string, signal?: AbortSignal): Promise<LoyaltyAccount> {
    return this.authed<LoyaltyAccount>(
      'GET',
      `/v1/organizations/${enc(orgId)}/loyalty/accounts/${enc(customerId)}`,
      undefined,
      signal,
    );
  }

  /**
   * Task 340, owner or manager only (the server checks): exchanges the client's stamps or points
   * for a reward; returns the coupon. 409 LOYALTY_NOT_ENOUGH, 409 LOYALTY_DISABLED.
   */
  redeemLoyaltyReward(
    orgId: string,
    customerId: string,
    rewardId: string,
    idempotencyKey?: string,
  ): Promise<LoyaltyCoupon> {
    return this.withSession(() => {
      const init = this.requestInit('POST', { rewardId }, true);
      if (idempotencyKey) init.headers = { ...init.headers, 'Idempotency-Key': idempotencyKey };
      return this.receive(
        `${loyaltyPath(orgId)}/accounts/${enc(customerId)}/redemptions`,
        init,
        readJson<LoyaltyCoupon>,
      );
    });
  }

  /** Task 340: a manual change (+ adds, − takes away) with a reason shown in the history. */
  adjustLoyaltyBalance(
    orgId: string,
    customerId: string,
    points: number,
    reason: string,
    idempotencyKey?: string,
    /** The branch's: which of the client's balances; only for a server that lists them. */
    currency?: string,
  ): Promise<LoyaltyAccount> {
    return this.withSession(() => {
      const init = this.requestInit('POST', { points, reason, currency }, true);
      if (idempotencyKey) init.headers = { ...init.headers, 'Idempotency-Key': idempotencyKey };
      return this.receive(
        `${loyaltyPath(orgId)}/accounts/${enc(customerId)}/adjustments`,
        init,
        readJson<LoyaltyAccount>,
      );
    });
  }

  /** Task 340: an unused coupon is withdrawn, its stamps or points go back. 409 COUPON_NOT_ACTIVE. */
  cancelLoyaltyCoupon(orgId: string, couponId: string, version: number): Promise<LoyaltyCoupon> {
    return this.authed<LoyaltyCoupon>(
      'POST',
      `${loyaltyPath(orgId)}/coupons/${enc(couponId)}/cancel`,
      { version },
    );
  }

  /** Task 206, owner or manager only (the server checks): the program settings (version 0 = never saved). */
  loyaltyProgram(orgId: string, signal?: AbortSignal): Promise<LoyaltyProgram> {
    return this.authed<LoyaltyProgram>('GET', `${loyaltyPath(orgId)}/program`, undefined, signal);
  }

  /** Saves the whole settings with the version read; 409 VERSION_CONFLICT when changed meanwhile. */
  saveLoyaltyProgram(orgId: string, body: LoyaltyProgramSave): Promise<LoyaltyProgram> {
    return this.authed<LoyaltyProgram>('PUT', `${loyaltyPath(orgId)}/program`, body);
  }

  /** N16 "Wyniki", owner and managers: the last 1, 3 or 12 months. */
  loyaltyResults(orgId: string, months: number, signal?: AbortSignal): Promise<LoyaltyResults> {
    return this.authed<LoyaltyResults>(
      'GET',
      `${loyaltyPath(orgId)}/results?months=${months}`,
      undefined,
      signal,
    );
  }

  /** N34: the goal, the booked and the earned money of a day; `visible: false` without the right. */
  dayPlan(
    orgId: string,
    locationId: string,
    date: string,
    signal?: AbortSignal,
  ): Promise<SalonDayPlan> {
    return this.authed<SalonDayPlan>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reports/plan?date=${date}`,
      undefined,
      signal,
    );
  }

  /** N34, the owner only: the goals of a full day and who sees them. */
  planSettings(
    orgId: string,
    locationId: string,
    signal?: AbortSignal,
  ): Promise<SalonPlanSettings> {
    return this.authed<SalonPlanSettings>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reports/plan-settings`,
      undefined,
      signal,
    );
  }

  savePlanSettings(
    orgId: string,
    locationId: string,
    body: SavePlanSettings,
  ): Promise<SalonPlanSettings> {
    return this.authed<SalonPlanSettings>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reports/plan-settings`,
      body,
    );
  }

  /** Task 345, owner or manager only (the server checks): the salon's customer tiers. */
  loyaltyTiers(orgId: string): Promise<LoyaltyTiers> {
    return this.authed<LoyaltyTiers>('GET', `${loyaltyPath(orgId)}/tiers`);
  }

  /** Replaces the whole list (lowest threshold first in the answer). */
  saveLoyaltyTiers(orgId: string, body: TiersSave): Promise<LoyaltyTiers> {
    return this.authed<LoyaltyTiers>('PUT', `${loyaltyPath(orgId)}/tiers`, body);
  }

  /** Task 346, owner or manager only (the server checks): extra stamps or points rules. */
  loyaltyBonusRules(orgId: string): Promise<LoyaltyBonusRules> {
    return this.authed<LoyaltyBonusRules>('GET', `${loyaltyPath(orgId)}/bonus-rules`);
  }

  /** Replaces the whole list. */
  saveLoyaltyBonusRules(orgId: string, body: BonusRulesSave): Promise<LoyaltyBonusRules> {
    return this.authed<LoyaltyBonusRules>('PUT', `${loyaltyPath(orgId)}/bonus-rules`, body);
  }

  /**
   * Task 347: stamps or points per service of one salon (replaces that salon's list; a service
   * left out follows the general rule). Answers with the whole program.
   */
  saveLoyaltyEarnRules(
    orgId: string,
    locationId: string,
    body: EarnRulesSave,
  ): Promise<LoyaltyProgram> {
    return this.authed<LoyaltyProgram>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/loyalty/earn-rules`,
      body,
    );
  }

  /** The reward catalogue (removed rewards left out). */
  loyaltyRewards(orgId: string): Promise<LoyaltyReward[]> {
    return this.authed<LoyaltyReward[]>('GET', `${loyaltyPath(orgId)}/rewards`);
  }

  addLoyaltyReward(orgId: string, reward: NewLoyaltyReward): Promise<LoyaltyReward> {
    return this.authed<LoyaltyReward>('POST', `${loyaltyPath(orgId)}/rewards`, reward);
  }

  /**
   * Task 348, "Zmień nagrodę": the whole reward with its place in the list and the version read;
   * 409 VERSION_CONFLICT when someone changed it meanwhile.
   */
  updateLoyaltyReward(
    orgId: string,
    rewardId: string,
    reward: Required<NewLoyaltyReward> & { sortOrder: number; version: number },
  ): Promise<LoyaltyReward> {
    return this.authed<LoyaltyReward>(
      'PUT',
      `${loyaltyPath(orgId)}/rewards/${enc(rewardId)}`,
      reward,
    );
  }

  /** "Usuń z katalogu": coupons clients already took stay valid. */
  removeLoyaltyReward(orgId: string, rewardId: string): Promise<void> {
    return this.remove(`${loyaltyPath(orgId)}/rewards/${enc(rewardId)}`);
  }

  /** The salon's latest stamps and points operations, newest first. */
  loyaltyTransactions(
    orgId: string,
    limit = 20,
    signal?: AbortSignal,
  ): Promise<LoyaltyTransaction[]> {
    return this.authed<LoyaltyTransaction[]>(
      'GET',
      `${loyaltyPath(orgId)}/transactions?${new URLSearchParams({ limit: String(limit), currencies: 'all' }).toString()}`,
      undefined,
      signal,
    );
  }

  /** Task 207, owner or manager only (the server checks): the settings (version 0 = never saved). */
  guardSettings(
    orgId: string,
    locationId: string,
    signal?: AbortSignal,
  ): Promise<CancellationGuard> {
    return this.authed<CancellationGuard>('GET', guardPath(orgId, locationId), undefined, signal);
  }

  /** Saves the whole settings with the version read; 409 VERSION_CONFLICT when changed meanwhile. */
  saveGuardSettings(
    orgId: string,
    locationId: string,
    body: CancellationGuard,
  ): Promise<CancellationGuard> {
    return this.authed<CancellationGuard>('PUT', guardPath(orgId, locationId), body);
  }

  /** The clients the protection marks now (empty while it is off). */
  guardedClients(orgId: string, locationId: string, signal?: AbortSignal): Promise<GuardedClients> {
    return this.authed<GuardedClients>(
      'GET',
      `${guardPath(orgId, locationId)}/clients`,
      undefined,
      signal,
    );
  }

  /** Task 161c, owner or manager only (the server checks): the client's cancellation-protection mark. */
  guardClient(
    orgId: string,
    locationId: string,
    customerId: string,
    signal?: AbortSignal,
  ): Promise<GuardedClient> {
    return this.authed<GuardedClient>(
      'GET',
      guardClientPath(orgId, locationId, customerId),
      undefined,
      signal,
    );
  }

  updateClientRule(
    orgId: string,
    locationId: string,
    customerId: string,
    rule: GuardedClient['rule'],
  ): Promise<GuardedClient> {
    return this.authed<GuardedClient>(
      'PUT',
      `${guardClientPath(orgId, locationId, customerId)}/rule`,
      { rule },
    );
  }

  /** "Zdejmij blokadę": counting starts again, the history stays. */
  releaseGuard(
    orgId: string,
    locationId: string,
    customerId: string,
    note: string,
  ): Promise<GuardedClient> {
    return this.authed<GuardedClient>(
      'POST',
      `${guardClientPath(orgId, locationId, customerId)}/release`,
      note.trim() ? { note: note.trim() } : {},
    );
  }

  /** Owner or manager only (the server checks): who waits for a free time, from a day on. */
  waitlist(
    orgId: string,
    locationId: string,
    from: string,
    signal?: AbortSignal,
  ): Promise<SalonWaitlist> {
    const query = new URLSearchParams({ from }).toString();
    return this.authed<SalonWaitlist>(
      'GET',
      `${waitlistPath(orgId, locationId)}?${query}`,
      undefined,
      signal,
    );
  }

  /** Who waits for the signed-in specialist, or for anyone they can serve. */
  myWaitlist(orgId: string, locationId: string, signal?: AbortSignal): Promise<MyWaitlist> {
    return this.authed<MyWaitlist>(
      'GET',
      `${waitlistPath(orgId, locationId)}/mine`,
      undefined,
      signal,
    );
  }

  /** The clients who came to the signed-in specialist, found by name only. */
  myClients(
    orgId: string,
    locationId: string,
    query: { search: string; limit: number; offset: number },
    signal?: AbortSignal,
  ): Promise<MyClientList> {
    const params = new URLSearchParams({
      ...(query.search ? { search: query.search } : {}),
      limit: String(query.limit),
      offset: String(query.offset),
    }).toString();
    return this.authed<MyClientList>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/my-clients?${params}`,
      undefined,
      signal,
    );
  }

  /** "Usuń z listy": the client gets no message; removing twice is fine. */
  removeFromWaitlist(orgId: string, locationId: string, entryId: string): Promise<unknown> {
    const path = `${waitlistPath(orgId, locationId)}/${enc(entryId)}/remove`;
    return this.withSession(async () => {
      const res = await this.request('POST', path, undefined, true);
      return res.status === 204 ? undefined : readJson<unknown>(res);
    });
  }

  /** The salon's services (with who performs each); inactive ones are left out on the screen. */
  services(orgId: string, locationId: string, signal?: AbortSignal): Promise<ServiceList> {
    return this.authed<ServiceList>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/services`,
      undefined,
      signal,
    );
  }

  promoCodes(org: string, loc: string, signal: AbortSignal) {
    return this.authed<PromoCodeList>('GET', promoPath(org, loc), undefined, signal);
  }

  savePromoCode(org: string, loc: string, terms: PromoTerms, current?: PromoCodeList[number]) {
    const path = promoPath(org, loc);
    return current
      ? this.authed<PromoCodeList>('PUT', path + '/' + enc(current.id), {
          ...terms,
          version: current.version,
        })
      : this.authed<PromoCodeList>('POST', path, terms);
  }

  /** "Refer a friend": the salon's switch, two numbers and two counters. */
  referral(org: string, signal: AbortSignal) {
    return this.authed<ReferralSettings>('GET', loyaltyPath(org) + '/referral', undefined, signal);
  }

  saveReferral(
    org: string,
    body: Pick<ReferralSettings, 'version' | 'enabled' | 'friendPercent' | 'rewardGrosze'>,
  ) {
    return this.authed<ReferralSettings>('PUT', loyaltyPath(org) + '/referral', body);
  }

  stopPromoCode(org: string, loc: string, code: PromoCodeList[number]) {
    return this.authed<PromoCodeList>('PUT', promoPath(org, loc) + '/' + enc(code.id) + '/stop', {
      version: code.version,
    });
  }

  /** Task 99: the salon's happy hours (everyone who works there may read them). */
  happyHours(orgId: string, locationId: string, signal?: AbortSignal): Promise<HappyHours> {
    return this.authed<HappyHours>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/happy-hours`,
      undefined,
      signal,
    );
  }

  /** Owner or manager only: replaces the whole list; visits already booked keep their price. */
  saveHappyHours(
    orgId: string,
    locationId: string,
    rules: HappyHourRule[],
    expectedRuleIds?: string[],
  ): Promise<HappyHours> {
    return this.authed<HappyHours>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/happy-hours`,
      { rules, expectedRuleIds },
    );
  }

  /** Task 93: the salon's service categories. */
  serviceCategories(
    orgId: string,
    locationId: string,
    signal?: AbortSignal,
  ): Promise<ServiceCategoryList> {
    return this.authed<ServiceCategoryList>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/service-categories`,
      undefined,
      signal,
    );
  }

  /** Owner or manager only: price, duration, bookable online. 409 VERSION_CONFLICT when changed meanwhile. */
  updateService(
    orgId: string,
    locationId: string,
    id: string,
    change: ServiceChange,
  ): Promise<ServiceList[number]> {
    return this.authed<ServiceList[number]>(
      'PATCH',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/services/${enc(id)}`,
      change,
    );
  }

  /** Task 310: owner or manager — a new service (a copy made with "Duplikuj"). */
  createService(
    orgId: string,
    locationId: string,
    body: NewService,
    idempotencyKey?: string,
  ): Promise<ServiceList[number]> {
    return this.withSession(() => {
      const init = this.requestInit('POST', body, true);
      if (idempotencyKey) init.headers = { ...init.headers, 'Idempotency-Key': idempotencyKey };
      return this.receive(
        `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/services`,
        init,
        readJson<ServiceList[number]>,
      );
    });
  }

  /** Task 312: owner or manager — who performs the service (replaces the list). */
  setServiceStaff(
    orgId: string,
    locationId: string,
    serviceId: string,
    staffIds: string[],
  ): Promise<ServiceList[number]> {
    return this.authed<ServiceList[number]>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/services/${enc(serviceId)}/staff`,
      { staffIds },
    );
  }

  /** Task 311: owner or manager — a new category; the server puts it at the end (task 254). */
  createServiceCategory(
    orgId: string,
    locationId: string,
    name: string,
    idempotencyKey?: string,
  ): Promise<ServiceCategoryList[number]> {
    return this.withSession(() => {
      const init = this.requestInit('POST', { name }, true);
      if (idempotencyKey) init.headers = { ...init.headers, 'Idempotency-Key': idempotencyKey };
      return this.receive(
        `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/service-categories`,
        init,
        readJson<ServiceCategoryList[number]>,
      );
    });
  }

  /**
   * Task 315: owner or manager — deletes a service that was never used; 409 SERVICE_IN_USE
   * when it has visits or is in a reward or coupon (hide it instead).
   */
  deleteService(orgId: string, locationId: string, serviceId: string): Promise<void> {
    return this.remove(
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/services/${enc(serviceId)}`,
    );
  }

  /** Task 316: owner or manager — a category's new name (send the version you read). */
  renameServiceCategory(
    orgId: string,
    locationId: string,
    categoryId: string,
    name: string,
    version: number,
  ): Promise<ServiceCategoryList[number]> {
    return this.authed<ServiceCategoryList[number]>(
      'PATCH',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/service-categories/${enc(categoryId)}`,
      { name, version },
    );
  }

  /** Task 316: owner or manager — deletes a category; its services stay, without a category. */
  deleteServiceCategory(orgId: string, locationId: string, categoryId: string): Promise<void> {
    return this.remove(
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/service-categories/${enc(categoryId)}`,
    );
  }

  /** Task 310: own prices and durations of the specialists, for every service of the salon. */
  staffPrices(orgId: string, locationId: string, signal?: AbortSignal): Promise<StaffPrices> {
    return this.authed<StaffPrices>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/staff-prices`,
      undefined,
      signal,
    );
  }

  /** Task 310: replaces the own prices of one service (owner or manager). */
  saveStaffPrices(
    orgId: string,
    locationId: string,
    serviceId: string,
    prices: { staffId: string; priceGrosze: number }[],
  ): Promise<StaffPrices> {
    return this.authed<StaffPrices>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/services/${enc(serviceId)}/staff-prices`,
      { prices },
    );
  }

  /** Task 310: replaces the own durations of one service (owner or manager). */
  saveStaffDurations(
    orgId: string,
    locationId: string,
    serviceId: string,
    durations: { staffId: string; durationMinutes: number }[],
  ): Promise<StaffPrices> {
    return this.authed<StaffPrices>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/services/${enc(serviceId)}/staff-durations`,
      { durations },
    );
  }

  /** Task 253: owner or manager — every service of the salon once, first to last. */
  /** Task 255: every category of the salon once, first to last (owner or manager). */
  reorderServiceCategories(
    orgId: string,
    locationId: string,
    categoryIds: string[],
  ): Promise<ServiceCategoryList> {
    return this.authed<ServiceCategoryList>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/service-categories/order`,
      { categoryIds },
    );
  }

  reorderServices(orgId: string, locationId: string, serviceIds: string[]): Promise<ServiceList> {
    return this.authed<ServiceList>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/services/order`,
      { serviceIds },
    );
  }

  /** Free start times of one specialist for a service on one day (salon-local date). */
  availability(
    orgId: string,
    locationId: string,
    query: { serviceId: string; staffId: string; date: string },
  ): Promise<Availability> {
    const params = new URLSearchParams({
      serviceId: query.serviceId,
      staffId: query.staffId,
      from: query.date,
      to: query.date,
    }).toString();
    return this.authed<Availability>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/availability?${params}`,
    );
  }

  /** What a visit written down as paid costs the client, with the sales tax in the USA. */
  visitPrice(
    orgId: string,
    locationId: string,
    query: { serviceId: string; staffId: string; start: string },
  ): Promise<VisitPriceQuote> {
    return this.authed<VisitPriceQuote>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/appointments/price?${new URLSearchParams(query).toString()}`,
    );
  }

  /** Books a client on behalf of the salon; the server checks the rights and the time again. */
  createAppointment(
    orgId: string,
    locationId: string,
    body: NewAppointment,
  ): Promise<AppointmentDetail> {
    return this.authed<AppointmentDetail>(
      'POST',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/appointments`,
      body,
    );
  }

  /** Moves a confirmed visit to another free time or specialist; the client gets an email. */
  reschedule(
    orgId: string,
    locationId: string,
    id: string,
    version: number,
    start: string,
    durationMinutes?: number,
    staffId?: string,
  ): Promise<AppointmentDetail> {
    return this.authed<AppointmentDetail>(
      'POST',
      `${appointmentPath(orgId, locationId, id)}/reschedule`,
      { version, start, durationMinutes, staffId },
    );
  }

  /** Cancels a visit for the salon, with the reason the client reads in the email. */
  cancel(
    orgId: string,
    locationId: string,
    id: string,
    version: number,
    reason: string,
    cancelledBy: 'salon' | 'customer' = 'salon',
  ): Promise<AppointmentDetail> {
    return this.authed<AppointmentDetail>(
      'POST',
      `${appointmentPath(orgId, locationId, id)}/cancel`,
      { version, reason, ...(cancelledBy === 'customer' ? { cancelledBy } : {}) },
    );
  }

  payNoShows(
    orgId: string,
    locationId: string,
    id: string,
    version: number,
  ): Promise<AppointmentDetail> {
    return this.authed<AppointmentDetail>(
      'POST',
      `${appointmentPath(orgId, locationId, id)}/no-shows-paid`,
      { version },
    );
  }

  /**
   * The salon report for a period (salon-local dates): the whole salon for an owner or manager,
   * a specialist's own visits with the "prices and own results" permission (403 otherwise).
   */
  report(
    orgId: string,
    locationId: string,
    from: string,
    to: string,
    signal?: AbortSignal,
    granularity?: SalonReport['granularity'],
  ): Promise<SalonReport> {
    const query = new URLSearchParams({ from, to });
    if (granularity) query.set('granularity', granularity);
    return this.authed<SalonReport>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reports?${query}`,
      undefined,
      signal,
    );
  }

  /**
   * Task 375: "Prowizje" — every specialist of the salon with their commission in percent.
   * Owners and managers only (a specialist gets 403).
   */
  commissions(orgId: string, locationId: string): Promise<StaffCommissions> {
    return this.authed<StaffCommissions>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reports/commissions`,
    );
  }

  /** Task 375: sets a specialist's commission (0–100, one decimal place); null removes it. */
  setCommission(
    orgId: string,
    locationId: string,
    staffId: string,
    change:
      number | null | { commissionPercent?: number | null; productCommissionPercent?: number },
  ): Promise<StaffCommissions> {
    return this.authed<StaffCommissions>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reports/commissions/${enc(staffId)}`,
      typeof change === 'object' && change !== null ? change : { commissionPercent: change },
    );
  }

  tillCheck(
    orgId: string,
    locationId: string,
    date: string,
    signal?: AbortSignal,
  ): Promise<TillCheck> {
    return this.authed<TillCheck>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/till-check?${new URLSearchParams({ date })}`,
      undefined,
      signal,
    );
  }

  setTillCheckCard(
    orgId: string,
    locationId: string,
    date: string,
    countedCardGrosze: number | null,
  ): Promise<TillCheck> {
    return this.authed<TillCheck>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/till-check/card`,
      { date, countedCardGrosze },
    );
  }

  /**
   * Task 232: the day's till — what the visits paid in cash brought and, once counted, the cash
   * in the till. Owners and managers only (a specialist gets 403).
   */
  tillClose(
    orgId: string,
    locationId: string,
    date: string,
    signal?: AbortSignal,
  ): Promise<TillClose> {
    const query = new URLSearchParams({ date }).toString();
    return this.authed<TillClose>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reports/till-close?${query}`,
      undefined,
      signal,
    );
  }

  /**
   * Task 232: "Zamknij kasę" — the cash counted at the end of the day; again replaces it.
   * Task 554: `nonCashChecked` — "Sprawdzono z terminalem i kontem" (left out — not checked).
   */
  closeTill(
    orgId: string,
    locationId: string,
    date: string,
    countedCashGrosze: number,
    note: string | null,
    nonCashChecked?: boolean,
    fiscal?: FiscalReport,
  ): Promise<TillClose> {
    return this.authed<TillClose>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reports/till-close`,
      {
        date,
        countedCashGrosze,
        note,
        ...(nonCashChecked === undefined ? {} : { nonCashChecked }),
        ...(fiscal ? { fiscal } : {}),
      },
    );
  }

  /** Task 236: "Wpłata / wypłata" — cash put into ("in") or taken out of ("out") the till. */
  addTillMovement(
    orgId: string,
    locationId: string,
    movement: { date: string; kind: 'in' | 'out'; amountGrosze: number; note: string },
    idempotencyKey: string,
  ): Promise<TillClose> {
    return this.withSession(() => {
      const init = this.requestInit('POST', movement, true);
      init.headers = { ...init.headers, 'Idempotency-Key': idempotencyKey };
      return this.receive(
        `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reports/till-movements`,
        init,
        readJson<TillClose>,
      );
    });
  }

  /** Task 236: removes a cash movement noted by mistake; answers the till of its day. */
  removeTillMovement(orgId: string, locationId: string, movementId: string): Promise<TillClose> {
    return this.authed<TillClose>(
      'DELETE',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reports/till-movements/${enc(movementId)}`,
    );
  }

  /**
   * Task 220: every visit of the period as the accountant's CSV (the same file as "Pobierz CSV"
   * in the cabinet; no client contacts). Same access as the report.
   */
  visitsCsv(
    orgId: string,
    locationId: string,
    from: string,
    to: string,
    locale: Locale,
  ): Promise<CsvFile> {
    return this.reportCsv('visits', orgId, locationId, from, to, locale);
  }

  /**
   * Task 238: the till's cash journal of the period ("CSV kasy": cash put in, taken out, till
   * closes). Owners and managers only.
   */
  tillCsv(
    orgId: string,
    locationId: string,
    from: string,
    to: string,
    locale: Locale,
  ): Promise<CsvFile> {
    return this.reportCsv('till', orgId, locationId, from, to, locale);
  }

  /**
   * Task 393: "CSV wypłat" — what each specialist earned in the period: visits, revenue,
   * commission, tips and the total to pay out. Owners and managers only.
   */
  payoutCsv(
    orgId: string,
    locationId: string,
    from: string,
    to: string,
    locale: Locale,
  ): Promise<CsvFile> {
    return this.reportCsv('payout', orgId, locationId, from, to, locale);
  }

  /**
   * Task 423: "CSV produktów" — every product sold at the visits of the period: date,
   * specialist, product, quantity, price and total. Same access as the report.
   */
  productsCsv(
    orgId: string,
    locationId: string,
    from: string,
    to: string,
    locale: Locale,
  ): Promise<CsvFile> {
    return this.reportCsv('products', orgId, locationId, from, to, locale);
  }

  /**
   * Task 455: "CSV historii magazynu" — every change of the stock in the period: date, product,
   * what happened, ± pieces, pieces after it, who and why. Owners and managers only.
   */
  stockHistoryCsv(
    orgId: string,
    locationId: string,
    from: string,
    to: string,
    locale: Locale,
  ): Promise<CsvFile> {
    return this.reportCsv('stock-history', orgId, locationId, from, to, locale);
  }

  /**
   * Task 269: every client of the network as a CSV file — the same file as "Pobierz CSV" in the
   * cabinet's client list (contacts, consent, visits, no-shows, the next visit, what they paid).
   * Owners only (the server checks it); every download is written to the audit log.
   */
  clientsCsv(orgId: string, locale: Locale, filters: ClientFilters = {}): Promise<CsvFile> {
    const params = new URLSearchParams({ lang: locale });
    // Task 275: with the list's filters on — only the clients of the list.
    setClientFilters(params, filters);
    const query = params.toString();
    return this.csvFile(
      `/v1/organizations/${enc(orgId)}/customers/export.csv?${query}`,
      'klienci.csv',
      locale,
    );
  }

  private reportCsv(
    file: 'visits' | 'till' | 'payout' | 'products' | 'stock-history',
    orgId: string,
    locationId: string,
    from: string,
    to: string,
    locale: Locale,
  ): Promise<CsvFile> {
    const query = new URLSearchParams({ from, to, locale }).toString();
    return this.csvFile(
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reports/${file}-csv?${query}`,
      `${file}-${from}-${to}.csv`,
      locale,
    );
  }

  /** Downloads a CSV file (signed in), keeping the server's file name. */
  /**
   * Task 385: the salon's reviews as a CSV file — the same as "Pobierz CSV opinii" in the cabinet,
   * with the list's filters. Owners and managers only (the server checks it).
   */
  reviewsCsv(
    orgId: string,
    locationId: string,
    locale: Locale,
    filter: {
      staffId?: string;
      serviceId?: string;
      rating?: number;
      unanswered?: boolean;
    } = {},
  ): Promise<CsvFile> {
    const params = new URLSearchParams({ lang: locale });
    if (filter.staffId) params.set('staffId', filter.staffId);
    if (filter.serviceId) params.set('serviceId', filter.serviceId);
    if (filter.rating) params.set('rating', String(filter.rating));
    if (filter.unanswered) params.set('unanswered', 'true');
    return this.csvFile(
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/reviews/export.csv?${params.toString()}`,
      'opinie.csv',
      locale,
    );
  }

  private async csvFile(path: string, fallbackName: string, locale: Locale): Promise<CsvFile> {
    return this.withSession(() =>
      this.receive(
        path,
        {
          method: 'GET',
          headers: {
            accept: 'text/csv',
            'accept-language': locale,
            ...(this.accessToken ? { authorization: `Bearer ${this.accessToken}` } : {}),
          },
        },
        async (res) => {
          const disposition = res.headers.get('content-disposition') ?? '';
          const fileName = /filename="([^"]+)"/.exec(disposition)?.[1] ?? fallbackName;
          // Spreadsheet programs need the byte order mark to read UTF-8 (fetch may drop it).
          const csv = await res.text();
          return { fileName, csv: csv.startsWith('\uFEFF') ? csv : `\uFEFF${csv}` };
        },
      ),
    );
  }

  private writeRefreshToken(value: string | null): Promise<void> {
    // A slower write from the previous account must finish before sign-out or a new sign-in.
    const write = this.tokenWrite.then(() => this.store.set(value));
    this.tokenWrite = write.catch(() => {});
    return write;
  }

  /** Full or broken storage must not refuse a sign-in the server has already accepted. */
  private async keepRefreshToken(session: ApiSession, value: string): Promise<void> {
    try {
      await this.writeRefreshToken(value);
      delete session.unsavedToken;
    } catch {
      session.unsavedToken = value;
    }
  }

  private refresh(signal?: AbortSignal): Promise<boolean> {
    const session = this.session;
    session.refreshing ??= this.renew(session).finally(() => {
      delete session.refreshing;
    });
    if (!signal) return session.refreshing;
    // Stopping one screen must leave the token rotation running for the other screens.
    const refreshing = session.refreshing;
    return new Promise<boolean>((resolve, reject) => {
      const cancel = () => reject(abortReason(signal));
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) cancel();
      refreshing.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
    });
  }

  private async renew(session: ApiSession): Promise<boolean> {
    await this.tokenWrite;
    const refreshToken = session.unsavedToken ?? (await this.store.get());
    if (this.session !== session || !refreshToken) return false;
    try {
      const tokens = await this.requestTokens('/v1/auth/refresh', { refreshToken });
      if (this.session !== session) return false;
      session.credentials = { accessToken: tokens.accessToken };
      if (tokens.refreshToken) await this.keepRefreshToken(session, tokens.refreshToken);
      return this.session === session;
    } catch (error) {
      if (this.session !== session) return false;
      if (error instanceof ApiError && error.status === 401) {
        delete session.credentials;
        delete session.unsavedToken;
        // The server refuses this token anyway, so a copy left on the phone opens nothing.
        await this.writeRefreshToken(null).catch(() => undefined);
        return false;
      }
      throw error;
    }
  }

  /** Repeat a 401 once with this account's renewed credentials, including late 401 responses. */
  private async withSession<T>(send: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) throw abortReason(signal);
    const session = this.session;
    if (!session.credentials) {
      if (!(await this.refresh(signal)) || this.session !== session)
        throw new ApiError(401, 'Not signed in');
      if (signal?.aborted) throw abortReason(signal);
    }
    const credentials = session.credentials;
    try {
      return await send();
    } catch (error) {
      if (signal?.aborted) throw abortReason(signal);
      if (!(error instanceof ApiError) || error.status !== 401 || this.session !== session)
        throw error;
      if (session.credentials === credentials && !(await this.refresh(signal))) throw error;
      if (signal?.aborted) throw abortReason(signal);
      if (this.session !== session || !session.credentials) throw error;
      return send();
    }
  }

  private authed<T>(
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    return this.withSession(
      () => this.call<T>(method, path, body, true, this.requestLocale, signal),
      signal,
    );
  }

  private authedUpload<T>(
    method: 'POST' | 'PUT',
    path: string,
    file: Blob,
    contentType: string,
  ): Promise<T> {
    return this.authed<T>(method, path, new Upload(file, contentType));
  }

  private async remove(path: string): Promise<void> {
    await this.withSession(() => this.request('DELETE', path, undefined, true));
  }

  private async requestTokens(
    path: string,
    body: unknown,
    locale = this.requestLocale,
  ): Promise<Tokens> {
    const { status, tokens } = await this.receive(
      path,
      this.requestInit('POST', body, false, locale),
      async (response) => ({ status: response.status, tokens: await readJson<Tokens>(response) }),
    );
    if (
      typeof tokens.accessToken !== 'string' ||
      !tokens.accessToken.trim() ||
      (tokens.refreshToken !== undefined &&
        (typeof tokens.refreshToken !== 'string' || !tokens.refreshToken.trim()))
    ) {
      throw new ApiError(status, 'Invalid session response');
    }
    return tokens;
  }

  private async call<T>(
    method: string,
    path: string,
    body?: unknown,
    auth = false,
    locale = this.requestLocale,
    signal?: AbortSignal,
  ): Promise<T> {
    return this.receive(path, this.requestInit(method, body, auth, locale, signal), readJson<T>);
  }

  private request(method: string, path: string, body?: unknown, auth = false) {
    return this.receive(path, this.requestInit(method, body, auth), (response) => response);
  }

  private requestInit(
    method: string,
    body?: unknown,
    auth = false,
    locale = this.requestLocale,
    signal?: AbortSignal,
  ): RequestInit {
    const headers: Record<string, string> = {
      accept: 'application/json',
      'accept-language': locale,
    };
    const upload = isUpload(body) ? body : null;
    if (upload) headers['content-type'] = upload.contentType;
    else if (body !== undefined) headers['content-type'] = 'application/json';
    if (auth && this.accessToken) headers.authorization = `Bearer ${this.accessToken}`;
    return {
      method,
      headers,
      signal,
      body: upload ? upload.file : body === undefined ? undefined : JSON.stringify(body),
    };
  }

  myStatement(orgId: string, locationId: string, month: string, signal?: AbortSignal) {
    return this.authed<StaffStatement>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/my-statement?month=${enc(month)}`,
      undefined,
      signal,
    );
  }

  /** «Мой анализ»: one's own numbers, or a specialist's for whoever sees the whole team. */
  myAnalysis(orgId: string, locationId: string, staffId?: string, signal?: AbortSignal) {
    return this.authed<MyAnalysis>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/my-analysis${
        staffId ? `?staffId=${enc(staffId)}` : ''
      }`,
      undefined,
      signal,
    );
  }

  /** «Цель на месяц»: always one's own; null removes it. */
  setMonthlyGoal(orgId: string, locationId: string, goal: MonthlyGoal) {
    return this.authed<MonthlyGoal>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/my-analysis/goal`,
      goal,
    );
  }

  getStaffAlertSettings(orgId: string, locationId: string) {
    return this.authed<StaffAlertSettings>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/staff-alert-settings`,
    );
  }

  saveStaffAlertSettings(
    orgId: string,
    locationId: string,
    changes: Partial<StaffAlertSettings> & { version: number },
  ) {
    return this.authed<StaffAlertSettings>(
      'PUT',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/staff-alert-settings`,
      changes,
    );
  }

  /** The evening report of a day: only the points the person chose. */
  dailyReport(orgId: string, locationId: string, date: string, signal?: AbortSignal) {
    return this.authed<DailyReport>(
      'GET',
      `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/daily-report?date=${enc(date)}`,
      undefined,
      signal,
    );
  }

  /** One's own settings; the owner can also read a colleague's. */
  dailyReportSettings(
    orgId: string,
    locationId: string,
    membershipId?: string,
    signal?: AbortSignal,
  ) {
    return this.authed<DailyReportSettings>(
      'GET',
      dailySettingsPath(orgId, locationId, membershipId),
      undefined,
      signal,
    );
  }

  saveDailyReportSettings(
    orgId: string,
    locationId: string,
    changes: Partial<DailyReportSettings> & { version: number },
    membershipId?: string,
  ) {
    return this.authed<DailyReportSettings>(
      'PUT',
      dailySettingsPath(orgId, locationId, membershipId),
      changes,
    );
  }
}

const dailySettingsPath = (orgId: string, locationId: string, membershipId?: string) =>
  `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/daily-report/settings` +
  (membershipId ? `?membershipId=${enc(membershipId)}` : '');

export type DailyReport = components['schemas']['DailyReport'];
export type DailyReportSettings = components['schemas']['DailyReportSettings'];
export type DailyReportSection = DailyReportSettings['sections'][number];
export type StaffAlertSettings = components['schemas']['StaffAlertSettings'];
export type MonthlyGoal = components['schemas']['MonthlyGoal'];
export type MyAnalysis = components['schemas']['MyAnalysis'];
export type StaffStatement = components['schemas']['StaffStatement'];

function abortReason(signal: AbortSignal): unknown {
  return signal.reason === undefined
    ? Object.assign(new Error('Request aborted'), { name: 'AbortError' })
    : signal.reason;
}

async function checkedResponse(res: Response): Promise<Response> {
  if (!res.ok) throw apiError(res.status, await res.json().catch(() => null));
  return res;
}

async function readJson<T>(res: Response): Promise<T> {
  const body = await res.text();
  try {
    const data: unknown = JSON.parse(body);
    if (data !== null && typeof data === 'object') return data as T;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  throw new ApiError(res.status, 'Invalid JSON response');
}

function apiError(status: number, data: unknown): ApiError {
  const affected = (data as { affectedCount?: unknown } | null)?.affectedCount;
  const error = (
    data as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null
  )?.error;
  const details = Array.isArray(error?.details)
    ? (error.details as unknown[]).filter(
        (d): d is { path: string; message: string } =>
          typeof (d as { path?: unknown })?.path === 'string' &&
          typeof (d as { message?: unknown })?.message === 'string',
      )
    : [];
  return new ApiError(
    status,
    typeof error?.message === 'string' ? error.message : `HTTP ${status}`,
    typeof error?.code === 'string' ? error.code : undefined,
    details,
    typeof affected === 'number' && affected > 0 ? affected : undefined,
    hoursWarning(data),
  );
}

const enc = encodeURIComponent;
const stockOrdersPath = (org: string, loc: string) =>
  `/v1/organizations/${enc(org)}/locations/${enc(loc)}/stock-orders`;
const promoPath = (org: string, loc: string) =>
  `/v1/organizations/${enc(org)}/locations/${enc(loc)}/promo-codes`;
const shippingOrdersPath = (org: string, loc: string) =>
  `/v1/organizations/${enc(org)}/locations/${enc(loc)}/shop/orders`;
const photosPath = (org: string, loc: string) =>
  `/v1/organizations/${enc(org)}/locations/${enc(loc)}/photos`;
const staffPath = (orgId: string, locationId: string, staffId: string) =>
  `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/staff/${enc(staffId)}`;
const voucherPath = (orgId: string, locationId: string) =>
  `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/gift-vouchers`;
const voucherOrdersPath = (orgId: string, locationId: string) =>
  `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/gift-voucher-orders`;
const voucherSettingsPath = (orgId: string, locationId: string) =>
  `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/gift-voucher-settings`;

const counterPath = (orgId: string, locationId: string) =>
  `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/counter-sales`;
const appointmentPath = (orgId: string, locationId: string, id: string) =>
  `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/appointments/${enc(id)}`;
const guardPath = (orgId: string, locationId: string) =>
  `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/cancellation-guard`;
const guardClientPath = (orgId: string, locationId: string, customerId: string) =>
  `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/cancellation-guard/clients/${enc(customerId)}`;
/** Task 337: a file sent as it is (the body of `authedUpload`), not as JSON. */
const salonInvibPath = (org: string, loc: string) =>
  `/v1/organizations/${enc(org)}/locations/${enc(loc)}/invib`;
const visitInvibPath = (org: string, loc: string, visit: string) =>
  `${appointmentPath(org, loc, visit)}/invib`;

export class Upload {
  constructor(
    readonly file: Blob,
    readonly contentType: string,
  ) {}
}
const isUpload = (body: unknown): body is Upload => body instanceof Upload;

const customerPath = (orgId: string, id: string) =>
  `/v1/organizations/${enc(orgId)}/customers/${enc(id)}`;
const blocksPath = (orgId: string, locationId: string) =>
  `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/time-blocks`;
const loyaltyPath = (orgId: string) => `/v1/organizations/${enc(orgId)}/loyalty`;
const waitlistPath = (orgId: string, locationId: string) =>
  `/v1/organizations/${enc(orgId)}/locations/${enc(locationId)}/waitlist`;
