import type {
  Availability,
  BookingConfirmed,
  CodeSent,
  Hold,
  HoldExtended,
  ClientAppointment,
  ClientAppointmentList,
  ClientCodeSent,
  ClientDataExport,
  ClientFavorites,
  ClientLoyalty,
  ClientLoyaltyCard,
  ClientMarketingList,
  ClientMarketingPreference,
  ClientPerson as ServerClientPerson,
  ClientSignIn,
  ClientVisitSummary,
  ClientWaitlist,
  ClientWaitlistEntry,
  PublicFreeToday,
  PublicGiftVoucher,
  PublicLocation,
  PublicReviews,
  PublicSalonDirectory,
  Slot,
  VisitCoupons,
  VisitProducts,
  UsedProducts,
  VisitPhoto,
  VisitPhotoList,
  VisitReview,
  WaitlistJoined,
} from '@beauty/api-client';
import type { components } from '@beauty/api-client';
import type { ReportReason } from './screens/reportWords';
import { appLocale, pickLocale } from './i18n';
import type { alertQuery, OfferQuery, OfferSearch, SearchAlert, Suggestions } from './offers';

/**
 * The client app's connection to the API: sign-in with an emailed code (no password, no
 * account to create) and "My visits" in every salon. No React Native imports here, so the
 * same code is tested with Vitest (test/api.test.ts).
 */

/** The languages of the app — the same list as the API. */
export type Locale =
  | 'pl'
  | 'uk'
  | 'ru'
  | 'en'
  | 'tr'
  | 'sq'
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
export type Scope = 'upcoming' | 'past';
/** Languages a salon or specialist can speak with clients (Belarusian too). */
export type SpokenLanguage = PublicSalonDirectory['items'][number]['languages'][number];
export type DirectorySalon = PublicSalonDirectory['items'][number];
export type Specialty = DirectorySalon['specialties'][number];
export type FavoriteSalon = ClientFavorites['items'][number];
export type {
  ClientDataExport,
  ClientWaitlist,
  ClientWaitlistEntry,
  VisitPhoto,
  VisitPhotoList,
  VisitReview,
  WaitlistJoined,
};
export type {
  Availability,
  PublicGiftVoucher,
  BookingConfirmed,
  ClientFavorites,
  CodeSent,
  Hold,
  PublicFreeToday,
  PublicLocation,
  PublicReviews,
  PublicSalonDirectory,
  Slot,
};

/** Task Q3: the "Sklep" tab — products salons sell to pick up at a visit. */
export type MarketProfile = components['schemas']['ClientMarketProfile'];
export type MarketChoice = NonNullable<MarketProfile['selection']>;
export type MarketCountry = MarketProfile['countries'][number];
/** What a promo code makes of the price of a held time (services only). */
export type PromoQuote = components['schemas']['PromoQuote'];
export type SpecialistPage = components['schemas']['SpecialistPage'];
export type NearestTime = components['schemas']['PublicNearestTime'];
export type TimeAlternatives = components['schemas']['TimeAlternatives'];
export type ShopList = components['schemas']['PublicShopList'];
export type MarketHome = components['schemas']['MarketHome'];
export type MasterPicks = components['schemas']['MasterPicks'];
export type MyCosmetics = components['schemas']['MyCosmetics'];
export type ShopProduct = components['schemas']['PublicShopProduct'];
export type ShopOffer = ShopProduct['offers'][number];
/** Task A20L: the signed-in client's Market basket and the order made from it. */
export type MarketBasket = components['schemas']['MarketBasket'];
export type MergedMarketBasket = components['schemas']['MergedMarketBasket'];
export type PlacedMarketOrder = components['schemas']['PlacedMarketOrder'];
/** "Portfel": a gift voucher in the client's account. */
export type ClientVoucherAdded = components['schemas']['ClientVoucherAdded'];
export type ClientVoucher = components['schemas']['ClientVoucherList']['items'][number];
/** A gift voucher ordered in the app, to be paid for at the salon. */
export type ClientVoucherOrder = components['schemas']['ClientVoucherOrder'];
export type AccountDeletion = components['schemas']['ClientAccountDeletion'];
export type AccountDeleted = components['schemas']['ClientAccountDeleted'];
export type ShippingOrder = components['schemas']['ShippingOrder'];
export type ShippingAddress = {
  name: string;
  phone: string;
  street: string;
  postalCode: string;
  city: string;
  country: 'PL';
};
export type ShippingBody = ShippingAddress & {
  locale: Locale;
  expectedShippingGrosze: number;
  items: { productId: string; quantity: number; expectedPriceGrosze: number }[];
};
export type ShopCategory = ShopProduct['category'];

/** A visit as every client sees it, signed in or by the link of the booking. */
export type BookedVisit = BookingConfirmed['appointment'];

/** Contact details the booking asks for (the same form as the web booking page). */
export interface BookingContact {
  name: string;
  /** E.164, e.g. +48600100200 (see normalizePhone in src/phone.ts). */
  phone: string;
  email: string;
  acceptTerms: true;
  marketingConsent: boolean;
}

/** "Change time" looks this many days ahead (the API gives at most 31 days per request). */
export const MOVE_DAYS = 21;

/** Task 80f: at most this many example photos per visit (the API checks it too). */
export const MAX_WISH_PHOTOS = 3;

/** The catalogue shows this many salons at a time (the API allows up to 50). */
export const PAGE_SIZE = 20;

export type InvibWork = components['schemas']['InvibWork'];
export type InvibFeed = components['schemas']['InvibFeed'];
export type InvibPicture = InvibFeed['items'][number];
export type InvibStyle = components['schemas']['InvibStyles']['styles'][number];
export type ClientInvibWorks = components['schemas']['ClientInvibWorks'];
export type InvibFeedQuery = {
  style?: string;
  city?: string;
  latitude?: number;
  longitude?: number;
  radiusKm?: number;
};

/** The web booking page of a salon (the app books inside itself; this is for sharing). */
export function bookingUrl(webUrl: string, locale: Locale, slug: string): string {
  return `${webUrl.replace(/\/+$/, '')}/${locale}/b/${encodeURIComponent(slug)}`;
}
/** The link a specialist gives out: their page on the website, which the app opens as its own. */
export function specialistUrl(
  webUrl: string,
  locale: Locale,
  slug: string,
  who: { handle: string; staffId: string },
): string {
  // These two addresses belong to the salon's own pages.
  const end = who.handle && !SALON_PAGES.includes(who.handle) ? who.handle : who.staffId;
  return `${bookingUrl(webUrl, locale, slug)}/${encodeURIComponent(end)}`;
}
export const SALON_PAGES = ['privacy', 'regulamin'];

/** The local date YYYY-MM-DD `days` days after `date` (calendar days, no time zone). */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Today's date in the salon's time zone (not the phone's): free times start from it. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** The name of the "Download my data" file, as on the site: my-data-YYYY-MM-DD.json. */
export function myDataFileName(data: Pick<ClientDataExport, 'exportedAt'>): string {
  return `my-data-${data.exportedAt.slice(0, 10)}.json`;
}

/** A fresh Idempotency-Key: a second tap (or a retry after a lost answer) does the change once. */
export function newRequestKey(): string {
  const uuid = (globalThis.crypto as { randomUUID?: () => string } | undefined)?.randomUUID?.();
  if (uuid) return uuid;
  return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * The signed-in client. `birthday` ("Mój dzień urodzin", "MM-DD") is absent in answers of a
 * server older than the field.
 */
export type ClientPerson = Omit<ServerClientPerson, 'birthday'> & { birthday?: string | null };

export type {
  ClientAppointment,
  ClientAppointmentList,
  VisitCoupons,
  VisitProducts,
  UsedProducts,
  ClientCodeSent,
  ClientLoyalty,
  ClientLoyaltyCard,
  ClientSignIn,
  ClientVisitSummary,
};

/** Where the session token lives: Keychain/Keystore on phones, browser storage in the web preview. */
export interface TokenStore {
  get(): Promise<string | null>;
  set(value: string | null): Promise<void>;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    readonly details: unknown = undefined,
    /** The fresh Market basket that comes with a refused change or order. */
    readonly basket?: MarketBasket,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The email the client typed, cleaned up; null when it is not an email address. */
export function parseEmail(input: string): string | null {
  const value = input.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : null;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

type JsonBody = Record<string, unknown> & { locale?: Locale };
/** What the Market catalogue is asked for; the filters and the order work on all its pages. */
export type ShopQuery = {
  q?: string;
  category?: ShopCategory;
  page?: number;
  /** 'start', or the mark of the next page. */
  cursor?: string;
  pageSize?: number;
  sort?: 'priceAsc' | 'priceDesc';
  brand?: string;
  salon?: string;
  available?: boolean;
  minPriceGrosze?: number;
  maxPriceGrosze?: number;
};
type MarketRead = { country?: string; signal: AbortSignal };
type PublicReadOptions = { locale: Locale; signal?: AbortSignal; refresh?: boolean };
const PUBLIC_CACHE_TTL_MS = 30_000;
const PUBLIC_CACHE_LIMIT = 32;

// The shop, photo uploader and other cancellable reads have their own ClientApi.
let requestLocale = pickLocale(Intl.DateTimeFormat().resolvedOptions().locale);

export function setRequestLocale(locale: Locale) {
  requestLocale = locale;
}

export class ClientApi {
  private publicLocale?: Locale;
  private readonly publicCache = new Map<string, { value?: unknown; expires: number }>();
  private sessionVersion = 0;

  get sessionId() {
    return this.sessionVersion;
  }

  private token: string | null = null;

  constructor(
    private readonly baseUrl: string,
    private readonly store: TokenStore,
    private readonly fetchFn: FetchFn = (input, init) => fetch(input, init),
  ) {}

  get signedIn(): boolean {
    return this.token !== null;
  }

  /** Emails a 6-digit code. Always accepted, whether or not the address has visits. */
  requestCode(email: string, locale: Locale): Promise<ClientCodeSent> {
    return this.call<ClientCodeSent>('POST', '/v1/client/auth/code', { email, locale });
  }

  /** Signs in; the session token (90 days) is kept on the phone. */
  async verifyCode(email: string, code: string, locale: Locale): Promise<ClientPerson> {
    const res = await this.call<ClientSignIn>('POST', '/v1/client/auth/verify', {
      email,
      code,
      locale,
      clientType: 'mobile',
    });
    if (!res.token) throw new ApiError(500, 'No session token in the answer');
    await this.keep(res.token, res.person);
    return res.person;
  }

  private async keep(token: string, person: ClientPerson): Promise<void> {
    this.token = token;
    this.sessionVersion++;
    try {
      await this.store.set(token);
    } catch {
      // The server has accepted the code. With full or broken storage the client signs in again
      // after closing the app.
    }
    setRequestLocale(appLocale(person.locale));
  }

  /**
   * On app start: the saved session, if the server still accepts it.
   * null = show the sign-in screen (nothing saved, or the session has ended).
   */
  async restore(): Promise<ClientPerson | null> {
    this.token = await this.store.get();
    this.sessionVersion++;
    if (!this.token) return null;
    try {
      const person = await this.me();
      if (person) setRequestLocale(appLocale(person.locale));
      return person;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null;
      throw error;
    }
  }

  async signOut(): Promise<void> {
    try {
      if (this.token) await this.authed<void>('POST', '/v1/client/auth/logout');
    } catch {
      // Signed out on this phone in any case; the session ends on the server when it expires.
    }
    await this.forget();
  }

  /** "Delete account": what it loses, cancels and keeps. */
  accountDeletion(): Promise<AccountDeletion> {
    return this.authed('GET', '/v1/client/account/deletion');
  }

  /**
   * Deletes the account everywhere. After a lost answer the same call gets the same answer, so the
   * token is forgotten only when the answer is here.
   */
  async deleteAccount(
    revision: string,
    code: string | undefined,
    signal: AbortSignal,
  ): Promise<AccountDeleted> {
    const body = { revision, ...(code ? { code } : {}) };
    const deleted = await this.authed<AccountDeleted>(
      'POST',
      '/v1/client/account/delete',
      body,
      {},
      signal,
    );
    await this.forget().catch(() => undefined);
    return deleted;
  }

  me(): Promise<ClientPerson> {
    return this.authed<ClientPerson>('GET', '/v1/client/me');
  }

  marketProfile(signal: AbortSignal): Promise<MarketProfile> {
    return this.signedIn
      ? this.authed('GET', '/v1/client/market', undefined, {}, signal)
      : this.call('GET', '/v1/client/market/countries', undefined, undefined, {}, signal);
  }

  saveMarket(choice: MarketChoice, signal: AbortSignal): Promise<MarketProfile> {
    return this.authed('PUT', '/v1/client/market', choice, {}, signal);
  }

  savedProducts(): Promise<components['schemas']['MarketFavorites']> {
    return this.authed('GET', '/v1/client/market/favorites');
  }

  saveProduct(id: string, saved: boolean): Promise<void> {
    return this.authed(
      saved ? 'PUT' : 'DELETE',
      '/v1/client/market/favorites/' + encodeURIComponent(id),
    );
  }

  importProducts(importId: string, ids: string[]): Promise<void> {
    return this.authed('POST', '/v1/client/market/favorites/import', { importId, ids });
  }

  marketBasket(): Promise<MarketBasket> {
    return this.authed('GET', '/v1/client/market/basket');
  }

  setBasketItem(marketOfferId: string, quantity: number, revision: number): Promise<MarketBasket> {
    const path = '/v1/client/market/basket/items/' + encodeURIComponent(marketOfferId);
    return this.authed('PUT', path, { quantity, revision });
  }

  setBasketPickup(slug: string, pickupAt: string, revision: number): Promise<MarketBasket> {
    const path = '/v1/client/market/basket/pickups/' + encodeURIComponent(slug);
    return this.authed('PUT', path, { pickupAt, revision });
  }

  confirmBasket(version: string): Promise<MarketBasket> {
    return this.authed('POST', '/v1/client/market/basket/confirm', { version });
  }

  mergeBasket(
    mergeId: string,
    items: { marketOfferId: string; quantity: number }[],
  ): Promise<MergedMarketBasket> {
    return this.authed('POST', '/v1/client/market/basket/merge', { mergeId, items });
  }

  /** The same key with the same version always gives the same order. */
  orderBasket(version: string, locale: Locale, key: string): Promise<PlacedMarketOrder> {
    return this.authed(
      'POST',
      '/v1/client/market/orders',
      { version, locale },
      { 'idempotency-key': key },
    );
  }

  marketingPreferences(locale: Locale, signal?: AbortSignal): Promise<ClientMarketingList> {
    return this.authed('GET', `/v1/client/me/marketing?locale=${locale}`, undefined, {}, signal);
  }

  setMarketingPreference(
    customerId: string,
    granted: boolean,
    locale: Locale,
  ): Promise<ClientMarketingPreference> {
    return this.authed('PUT', `/v1/client/me/marketing/${encodeURIComponent(customerId)}`, {
      granted,
      locale,
    });
  }

  setReceiveVisitSummary(receiveVisitSummary: boolean): Promise<ClientPerson> {
    return this.authed('PATCH', '/v1/client/me', { receiveVisitSummary });
  }

  /** "Mój dzień urodzin": "MM-DD" (no year), or null to remove it. */
  setBirthday(birthday: string | null): Promise<ClientPerson> {
    return this.authed<ClientPerson>('PATCH', '/v1/client/me', { birthday });
  }

  registerPushDevice(token: string, platform: 'ios' | 'android', locale: Locale): Promise<void> {
    return this.authed('POST', '/v1/client/push-devices', { token, platform, locale });
  }

  /** The language of the app is also the language of the salon's emails to this client. */
  setLocale(locale: Locale): Promise<ClientPerson> {
    setRequestLocale(locale);
    this.usePublicLocale(locale);
    return this.authed<ClientPerson>('PATCH', '/v1/client/me', { locale });
  }

  /**
   * Task 97 — "Download my data" (GDPR access and portability, as on the site): everything the
   * salons keep about the signed-in client, found by the confirmed email.
   */
  exportData(): Promise<ClientDataExport> {
    return this.authed<ClientDataExport>('GET', '/v1/client/export');
  }

  /** Task 293: "Twoje wizyty" — visits that took place in every salon and what they cost. */
  visitSummary(): Promise<ClientVisitSummary> {
    return this.authed<ClientVisitSummary>('GET', '/v1/client/me/summary');
  }

  /** Visits in all salons: upcoming (soonest first) or past (latest 50). */
  appointments(scope: Scope): Promise<ClientAppointmentList> {
    return this.authed<ClientAppointmentList>('GET', `/v1/client/appointments?scope=${scope}`);
  }

  visitBonus(visit: Hold) {
    return this.authed<{ availableGrosze: number }>(
      'POST',
      '/v1/client/holds/' + encodeURIComponent(visit.holdId) + '/bonus',
      { holdToken: visit.holdToken },
    );
  }

  /** The server's price of a held time with a promo code; nothing is used up yet. */
  promoQuote(hold: Hold, code: string): Promise<PromoQuote> {
    return this.authed<PromoQuote>(
      'POST',
      `/v1/client/holds/${encodeURIComponent(hold.holdId)}/promo-code`,
      { holdToken: hold.holdToken, code },
    );
  }

  /** Uses a promo code on a booked visit; the same code again changes nothing. */
  applyPromo(id: string, code: string): Promise<ClientAppointment> {
    return this.authed<ClientAppointment>(
      'PUT',
      `/v1/client/appointments/${encodeURIComponent(id)}/promo-code`,
      { code },
    );
  }

  reserveBonus(id: string, amountGrosze: number) {
    return this.authed<ClientAppointment>(
      'PUT',
      '/v1/client/appointments/' + encodeURIComponent(id) + '/bonus',
      { amountGrosze },
    );
  }

  appointment(id: string, signal?: AbortSignal): Promise<ClientAppointment> {
    return this.authed<ClientAppointment>(
      'GET',
      `/v1/client/appointments/${encodeURIComponent(id)}`,
      undefined,
      {},
      signal,
    );
  }

  /** My coupons in the visit's salon: the ones used on it, and the others with what each takes off. */
  visitCoupons(id: string): Promise<VisitCoupons> {
    return this.authed<VisitCoupons>(
      'GET',
      `/v1/client/appointments/${encodeURIComponent(id)}/coupons`,
    );
  }

  /** Task Q3: "Produkty do odbioru" — products I put aside for my visit, and the salon's others. */
  visitProducts(id: string): Promise<VisitProducts> {
    return this.authed<VisitProducts>(
      'GET',
      `/v1/client/appointments/${encodeURIComponent(id)}/products`,
    );
  }

  /** Task Q3: "Odbiorę przy wizycie" — one piece by default put aside, paid at the salon. */
  reserveProduct(
    id: string,
    productId: string,
    quantity = 1,
    options?: { ifAbsent: boolean },
  ): Promise<VisitProducts> {
    return this.authed<VisitProducts>(
      'POST',
      `/v1/client/appointments/${encodeURIComponent(id)}/products`,
      { productId, quantity, ...options },
    );
  }

  /** What the specialist of this visit recommended and still can be bought. */
  masterPicks(id: string): Promise<MasterPicks> {
    return this.authed<MasterPicks>(
      'GET',
      `/v1/client/appointments/${encodeURIComponent(id)}/products/picks`,
    );
  }

  /** N62: used at my visits, recommended by my specialist and bought by me, each on its own. */
  myCosmetics(country?: string, signal?: AbortSignal): Promise<MyCosmetics> {
    const query = country ? '?country=' + encodeURIComponent(country) : '';
    return this.authed<MyCosmetics>('GET', '/v1/client/cosmetics' + query, undefined, {}, signal);
  }

  /** N65: the reminder to buy a product again, on or off. */
  buyAgainReminders(reminders: boolean): Promise<{ reminders: boolean }> {
    return this.authed('PUT', '/v1/client/cosmetics/reminders', { reminders });
  }

  /** Task Q3 (screen C): products used at my visit, and my next visit in that salon. */
  usedProducts(id: string): Promise<UsedProducts> {
    return this.authed<UsedProducts>(
      'GET',
      `/v1/client/appointments/${encodeURIComponent(id)}/products/used`,
    );
  }

  orderPickup(id: string, productId: string): Promise<UsedProducts> {
    return this.authed<UsedProducts>(
      'POST',
      `/v1/client/appointments/${encodeURIComponent(id)}/products/pickup`,
      { productId, quantity: 1 },
    );
  }

  /** Task Q3 (screen C): "Odłóż na następną wizytę" — one piece on my next visit. */
  reserveForNext(id: string, productId: string): Promise<UsedProducts> {
    return this.authed<UsedProducts>(
      'POST',
      `/v1/client/appointments/${encodeURIComponent(id)}/products/next`,
      { productId, quantity: 1 },
    );
  }

  /**
   * Task Q3 (screen C): right after booking, puts the products that came with "Umów kolejną
   * wizytę" aside for the new visit — by its "manage" token, signed in or not.
   */
  reserveByToken(manageToken: string, productId: string): Promise<VisitProducts> {
    return this.call<VisitProducts>(
      'POST',
      `/v1/public/appointments/${encodeURIComponent(manageToken)}/products`,
      { productId, quantity: 1 },
    );
  }

  /**
   * The visit behind its "manage" token, for a client without a session: the same calls as for
   * a signed-in client's visit, so the screens share one code (the id is in the token).
   */
  byManageToken(manageToken: string) {
    const path = `/v1/public/appointments/${encodeURIComponent(manageToken)}`;
    return {
      appointment: () => this.call<BookedVisit>('GET', path),
      cancel: (_id: string, key: string) =>
        this.call<BookedVisit>('POST', `${path}/cancel`, {}, undefined, {
          'idempotency-key': key,
        }),
      reschedule: (_id: string, start: string, key: string) =>
        this.call<BookedVisit>('POST', `${path}/reschedule`, { start }, undefined, {
          'idempotency-key': key,
        }),
      visitProducts: () => this.call<VisitProducts>('GET', `${path}/products`),
      reserveProduct: (_id: string, productId: string, quantity = 1) =>
        this.call<VisitProducts>('POST', `${path}/products`, { productId, quantity }),
      unreserveProduct: (_id: string, reservationId: string) =>
        this.call<VisitProducts>('DELETE', `${path}/products/${encodeURIComponent(reservationId)}`),
    };
  }

  /** Task Q3: takes a product back, until the visit starts. */
  unreserveProduct(id: string, reservationId: string): Promise<VisitProducts> {
    return this.authed<VisitProducts>(
      'DELETE',
      `/v1/client/appointments/${encodeURIComponent(id)}/products/${encodeURIComponent(reservationId)}`,
    );
  }

  /** Uses one of my coupons on an upcoming visit (until the salon's deadline). */
  useCoupon(id: string, couponId: string): Promise<ClientAppointment> {
    return this.authed<ClientAppointment>(
      'POST',
      `/v1/client/appointments/${encodeURIComponent(id)}/coupons`,
      { couponId },
    );
  }

  /** Takes a coupon off an upcoming visit; it can be used again. */
  dropCoupon(id: string, couponId: string): Promise<ClientAppointment> {
    return this.authed<ClientAppointment>(
      'POST',
      `/v1/client/appointments/${encodeURIComponent(id)}/coupons/${encodeURIComponent(couponId)}/remove`,
    );
  }

  /**
   * Cancels a visit (until the salon's deadline — otherwise TOO_LATE_TO_CHANGE).
   * One key per tap of "Yes": a repeated request does not cancel twice.
   */
  /** Task 22: a link to the visit as an .ics file; opening it adds the visit to the calendar. */
  calendarLink(id: string): Promise<{ url: string }> {
    return this.authed<{ url: string }>(
      'POST',
      `/v1/client/appointments/${encodeURIComponent(id)}/calendar-link`,
      {},
    );
  }

  /** Task 80: the visit's wishes, until the visit starts (VISIT_NOT_CHANGEABLE after). */
  updateWishes(id: string, wishes: ClientAppointment['wishes']): Promise<ClientAppointment> {
    return this.authed<ClientAppointment>(
      'PUT',
      `/v1/client/appointments/${encodeURIComponent(id)}/wishes`,
      wishes,
    );
  }

  /** Task 165b: my review of the visit and whether I can (still) write or change it. */
  visitReview(id: string): Promise<VisitReview> {
    return this.authed<VisitReview>(
      'GET',
      `/v1/client/appointments/${encodeURIComponent(id)}/review`,
    );
  }

  /** Task 165b: 1–5 stars and optional words (REVIEW_NOT_POSSIBLE when it is no longer possible). */
  writeReview(id: string, rating: number, text: string, onlySalon?: boolean): Promise<VisitReview> {
    return this.authed<VisitReview>(
      'PUT',
      `/v1/client/appointments/${encodeURIComponent(id)}/review`,
      { rating, text, private: onlySalon },
    );
  }

  /** Task 80j: my example photos for the visit and when they are deleted. */
  visitPhotos(id: string): Promise<VisitPhotoList> {
    return this.authed<VisitPhotoList>(
      'GET',
      `/v1/client/appointments/${encodeURIComponent(id)}/photos`,
    );
  }

  /** Task 80j: removes one of my photos, until the visit starts (TOO_LATE_TO_CHANGE after). */
  removeVisitPhoto(id: string, photoId: string): Promise<void> {
    return this.authed<void>(
      'DELETE',
      `/v1/client/appointments/${encodeURIComponent(id)}/photos/${encodeURIComponent(photoId)}`,
    );
  }

  cancel(id: string, key: string = newRequestKey()): Promise<ClientAppointment> {
    return this.authed<ClientAppointment>(
      'POST',
      `/v1/client/appointments/${encodeURIComponent(id)}/cancel`,
      {},
      { 'idempotency-key': key },
    );
  }

  /**
   * Free times of the visit's specialist for the same service, `days` days from `from`
   * (the salon's local date). Public: the same answer the booking page gets.
   */
  freeTimes(
    visit: Pick<BookedVisit, 'service' | 'staff' | 'salon'>,
    from: string,
    days: number = MOVE_DAYS,
  ): Promise<Availability> {
    const params = new URLSearchParams({
      serviceId: visit.service.id,
      staffId: visit.staff.id,
      from,
      to: addDays(from, days - 1),
    });
    return this.call<Availability>(
      'GET',
      `/v1/public/locations/${encodeURIComponent(visit.salon.slug)}/availability?${params.toString()}`,
    );
  }

  /** Free times of a salon for a service (`staffId` omitted = any specialist). Public. */
  availability(
    slug: string,
    query: {
      serviceId: string;
      staffId?: string;
      /** Task 70c: "any of these" — the specialists of one price line (ignored with staffId). */
      staffIds?: string[];
      from: string;
      to: string;
    },
  ): Promise<Availability> {
    const params = new URLSearchParams({
      serviceId: query.serviceId,
      from: query.from,
      to: query.to,
    });
    if (query.staffId) params.set('staffId', query.staffId);
    else if (query.staffIds?.length) params.set('staffIds', query.staffIds.join(','));
    return this.call<Availability>(
      'GET',
      `/v1/public/locations/${encodeURIComponent(slug)}/availability?${params.toString()}`,
    );
  }

  /**
   * Moves a visit to a free time (`start` of a slot from freeTimes), with the same specialist.
   * Until the salon's deadline — otherwise TOO_LATE_TO_CHANGE; a time taken meanwhile — SLOT_TAKEN.
   */
  reschedule(id: string, start: string, key: string = newRequestKey()): Promise<ClientAppointment> {
    return this.authed<ClientAppointment>(
      'POST',
      `/v1/client/appointments/${encodeURIComponent(id)}/reschedule`,
      { start },
      { 'idempotency-key': key },
    );
  }

  /** PLN balances, coupons and transaction history by salon. */
  loyalty(): Promise<ClientLoyalty> {
    return this.authed<ClientLoyalty>('GET', '/v1/client/loyalty');
  }

  /** The gift vouchers in the client's account, in every salon. */
  vouchers() {
    return this.authed<components['schemas']['ClientVoucherList']>(
      'GET',
      '/v1/client/gift-vouchers',
    );
  }

  /** Salons the client knows (visited or favourite) that sell gift vouchers in the app. */
  voucherSalons() {
    return this.authed<components['schemas']['ClientVoucherSalonList']>(
      'GET',
      '/v1/client/gift-voucher-salons',
    );
  }

  /** Orders a voucher to pay for at the salon. One key per order: a repeat does not make a second. */
  orderVoucher(
    input: {
      slug: string;
      amountGrosze: number;
      gift: { to: string; message: string | null; from: string | null } | null;
      buyerName?: string;
    },
    key: string,
  ) {
    return this.authed<ClientVoucherOrder>('POST', '/v1/client/gift-voucher-orders', input, {
      'idempotency-key': key,
    });
  }

  /** Cancels an unpaid order; again → the same answer. */
  cancelVoucherOrder(id: string) {
    return this.authed<ClientVoucherOrder>(
      'POST',
      `/v1/client/gift-voucher-orders/${encodeURIComponent(id)}/cancel`,
    );
  }

  /** Adds a voucher by its code; `chooseSalon` = several salons have this code. */
  addVoucher(code: string, locationId?: string) {
    return this.authed<ClientVoucherAdded>('POST', '/v1/client/gift-vouchers', {
      code,
      ...(locationId ? { locationId } : {}),
    });
  }

  /**
   * Booking, step 1: holds a free time for 10 minutes. `staffId` omitted = any specialist.
   * A previous hold of this booking is released (`releaseHoldToken`). No sign-in needed.
   */
  hold(
    slug: string,
    input: {
      serviceId: string;
      staffId?: string;
      staffIds?: string[];
      start: string;
      releaseHoldToken?: string;
      /** The booking funnel: this one attempt to book (see bookingFunnel.ts). */
      attemptId?: string;
    },
    key: string = newRequestKey(),
  ): Promise<Hold> {
    return this.call<Hold>(
      'POST',
      `/v1/public/locations/${encodeURIComponent(slug)}/holds`,
      // Task Q2: the salon sees the booking came from the client app ("Skąd przyszli").
      { ...input, channel: 'app' },
      undefined,
      { 'idempotency-key': key },
    );
  }

  /** Booking, step 2: contact details; a 6-digit code goes to the email (again = resend). */
  sendBookingCode(hold: Hold, contact: BookingContact, locale: Locale): Promise<CodeSent> {
    return this.call<CodeSent>('POST', `/v1/public/holds/${encodeURIComponent(hold.holdId)}/code`, {
      holdToken: hold.holdToken,
      ...contact,
      locale,
      codeChannel: 'email',
    });
  }

  /**
   * The chosen time is taken: the nearest ones of the same specialist and the same hour with the
   * others. Only reads; POST keeps the hold's token out of the address.
   */
  alternatives(
    slug: string,
    lost: { serviceId: string; staffId?: string; start: string; holdToken?: string },
  ): Promise<TimeAlternatives> {
    return this.call('POST', `/v1/public/locations/${encodeURIComponent(slug)}/alternatives`, lost);
  }

  /** The booking funnel: a step the client reached. No name, device or account goes with it. */
  bookingEvent(
    slug: string,
    event: {
      attemptId: string;
      step: 'salon_opened' | 'started' | 'times_shown' | 'no_times' | 'details_opened';
    },
  ): Promise<void> {
    return this.call<void>(
      'POST',
      `/v1/public/locations/${encodeURIComponent(slug)}/booking-events`,
      { ...event, source: 'app' },
    );
  }

  /**
   * Booking, step 3: the code from the email books the visit and signs the client in. The same
   * code twice (a lost answer, a second tap) books once: the key is the hold and the code, as on
   * the web. The session comes only with the first answer.
   */
  async confirmBooking(
    hold: Hold,
    code: string,
    /** Task 80: only when the salon asks (see wishesToSend). */
    wishes?: ClientAppointment['wishes'],
    payNoticeAccepted = false,
    products?: { productId: string; quantity: number }[],
    invibWorkId?: string,
  ): Promise<BookingConfirmed> {
    const confirmed = await this.call<BookingConfirmed>(
      'POST',
      `/v1/public/holds/${encodeURIComponent(hold.holdId)}/confirm`,
      {
        holdToken: hold.holdToken,
        code,
        signIn: true,
        clientType: 'mobile',
        ...(products ? { products } : {}),
        ...(invibWorkId ? { invibWorkId } : {}),
        ...(wishes ? { wishes } : {}),
        ...(payNoticeAccepted ? { payNoticeAccepted } : {}),
      },
      undefined,
      {
        'idempotency-key': `confirm-${hold.holdId}-${code}${payNoticeAccepted ? '-notice' : ''}${
          invibWorkId ? '-work' : ''
        }`,
      },
    );
    const session = confirmed?.session;
    if (session?.token && session.person) await this.keep(session.token, session.person);
    return confirmed;
  }

  /**
   * Task 180e: signed in - the held time is booked without a code; the email is the session's.
   * Once per hold (a lost answer, a second tap), like the code step.
   */
  confirmBookingSignedIn(
    hold: Hold,
    contact: Omit<BookingContact, 'email'>,
    locale: Locale,
    wishes?: ClientAppointment['wishes'],
    payNoticeAccepted = false,
    bonusGrosze?: number,
    /** Booked only at this price: another one is answered with PROMO_PRICE_CHANGED. */
    promoCode?: { code: string; expectedTotalGrosze: number },
    products?: { productId: string; quantity: number }[],
    invibWorkId?: string,
  ): Promise<BookingConfirmed> {
    return this.authed<BookingConfirmed>(
      'POST',
      `/v1/client/holds/${encodeURIComponent(hold.holdId)}/confirm`,
      {
        holdToken: hold.holdToken,
        ...contact,
        locale,
        ...(bonusGrosze ? { bonusGrosze } : {}),
        ...(promoCode ? { promoCode } : {}),
        ...(products ? { products } : {}),
        ...(invibWorkId ? { invibWorkId } : {}),
        ...(wishes ? { wishes } : {}),
        ...(payNoticeAccepted ? { payNoticeAccepted } : {}),
      },
      {
        'idempotency-key': `confirm-signed-in-${hold.holdId}${payNoticeAccepted ? '-notice' : ''}${
          invibWorkId ? '-work' : ''
        }`,
      },
    );
  }

  /**
   * Task 80f: "Pokaż, co chcesz" — one example photo added to the held time (JPEG, PNG or
   * WebP, at most 3 MB); it stays with the visit once it is booked. Only for services where
   * the salon asks for photos (PHOTOS_NOT_ASKED otherwise), at most 3 (TOO_MANY_PHOTOS).
   */
  async addHoldPhoto(hold: Hold, photo: Blob, contentType: string): Promise<VisitPhoto> {
    const res = await this.fetchFn(
      `${this.baseUrl}/v1/public/holds/${encodeURIComponent(hold.holdId)}/photos`,
      {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'accept-language': requestLocale,
          'content-type': contentType,
          'x-hold-token': hold.holdToken,
        },
        body: photo,
      },
    );
    return this.answer<VisitPhoto>(res);
  }

  holdPhotos(hold: Hold): Promise<VisitPhotoList> {
    return this.call<VisitPhotoList>(
      'GET',
      `/v1/public/holds/${encodeURIComponent(hold.holdId)}/photos`,
      undefined,
      undefined,
      { 'x-hold-token': hold.holdToken },
    );
  }

  /** Takes an example photo off the held time. */
  removeHoldPhoto(hold: Hold, photoId: string): Promise<void> {
    return this.call<void>(
      'DELETE',
      `/v1/public/holds/${encodeURIComponent(hold.holdId)}/photos/${encodeURIComponent(photoId)}`,
      undefined,
      undefined,
      { 'x-hold-token': hold.holdToken },
    );
  }

  /** "2 minutes left. Extend?": 10 more minutes from now; a second tap changes nothing. */
  extendHold(hold: Hold): Promise<HoldExtended> {
    return this.call<HoldExtended>(
      'POST',
      `/v1/public/holds/${encodeURIComponent(hold.holdId)}/extend`,
      { holdToken: hold.holdToken },
    );
  }

  /** Gives a held time back (the client left the booking). Errors do not matter. */
  async releaseHold(hold: Hold): Promise<void> {
    try {
      await this.call<void>('POST', `/v1/public/holds/${encodeURIComponent(hold.holdId)}/release`, {
        holdToken: hold.holdToken,
      });
    } catch {
      // The hold ends by itself after 10 minutes.
    }
  }

  /** Salons open for online booking; `language` — spoken by the salon or one of its staff. No sign-in. */
  directory(
    query: {
      page?: number;
      /** Task 192: several = salons speaking any of them. */
      language?: SpokenLanguage[];
      /** Task 160: kind of place (what one of its specialists does). */
      specialty?: Specialty;
      /** Task 180b: "Czego szukasz?" — a service or the salon's name, a city or street. */
      q?: string;
      /** Task 180b: "W pobliżu" — the nearest salons first, with `distanceKm`. */
      near?: { latitude: number; longitude: number };
      /** Task 365: "Otwarte teraz" — only salons open right now. */
      openNow?: boolean;
      /** Task 378: "Najlepiej oceniane" — the salons with the best stars first. */
      bestRated?: boolean;
      /** Task 401: "Inne salony w pobliżu" — the salons nearest to this salon (slug), without it. */
      nearSalon?: string;
      pageSize?: number;
    } = {},
    options?: PublicReadOptions,
  ): Promise<PublicSalonDirectory> {
    const params = new URLSearchParams({
      page: String(query.page ?? 1),
      pageSize: String(query.pageSize ?? PAGE_SIZE),
    });
    if (query.language?.length) params.set('language', query.language.join(','));
    if (query.specialty) params.set('specialty', query.specialty);
    if (query.q?.trim()) params.set('q', query.q.trim());
    if (query.openNow) params.set('openNow', 'true');
    if (query.bestRated) params.set('sort', 'rating');
    if (query.nearSalon) params.set('nearSalon', query.nearSalon);
    if (query.near) {
      const { latitude, longitude } = query.near;
      params.set('near', `${latitude.toFixed(4)},${longitude.toFixed(4)}`);
    }
    return this.cachedPublic<PublicSalonDirectory>(`/v1/public/locations?${params}`, options);
  }

  /**
   * Task Q3: the "Sklep" tab — every product some salon sells online, with the salons offering
   * it (cheapest available first). No sign-in. At the launch each is picked up and paid at the
   * salon.
   */
  shop(query: ShopQuery = {}, market?: MarketRead): Promise<ShopList> {
    // The server knows its pages by a mark; a number is for a server that does not give one.
    const params = new URLSearchParams(
      query.cursor ? { cursor: query.cursor } : { page: String(query.page ?? 1) },
    );
    params.set('pageSize', String(query.pageSize ?? 24));
    if (query.q?.trim()) params.set('q', query.q.trim());
    if (query.category) params.set('category', query.category);
    if (query.sort) params.set('sort', query.sort);
    if (query.brand) params.set('brand', query.brand);
    if (query.salon) params.set('salon', query.salon);
    if (query.available) params.set('available', 'true');
    if (query.minPriceGrosze != null) params.set('minPriceGrosze', String(query.minPriceGrosze));
    if (query.maxPriceGrosze != null) params.set('maxPriceGrosze', String(query.maxPriceGrosze));
    if (market?.country) params.set('country', market.country);
    return this.call<ShopList>(
      'GET',
      `/v1/public/shop/products?${params}`,
      undefined,
      market ? (this.token ?? undefined) : undefined,
      {},
      market?.signal,
    );
  }

  /** N60: the Market home. Signed in, it also has what is this client's own. */
  marketHome(
    query: { country?: string; city?: string; near?: string },
    signal: AbortSignal,
  ): Promise<MarketHome> {
    const params = new URLSearchParams(
      Object.entries(query).filter((entry): entry is [string, string] => !!entry[1]),
    );
    return this.call<MarketHome>(
      'GET',
      `/v1/public/shop/home?${params}`,
      undefined,
      this.token ?? undefined,
      {},
      signal,
    );
  }

  salonProducts(slug: string, signal?: AbortSignal, country?: string) {
    return this.call<components['schemas']['PublicSalonProducts']>(
      'GET',
      `/v1/public/locations/${encodeURIComponent(slug)}/products` +
        (country ? `?country=${encodeURIComponent(country)}` : ''),
      undefined,
      this.token ?? undefined,
      {},
      signal,
    );
  }

  clientContact(signal?: AbortSignal) {
    return this.authed<components['schemas']['ClientContact']>(
      'GET',
      '/v1/client/me/contact',
      undefined,
      {},
      signal,
    );
  }

  shippingCode(slug: string, email: string, locale: Locale) {
    return this.call('POST', `/v1/public/locations/${encodeURIComponent(slug)}/shop/orders/code`, {
      email,
      locale,
    });
  }

  orderDelivery(
    slug: string,
    body: ShippingBody,
    key: string,
    guest?: { email: string; code: string },
  ) {
    const path = `/locations/${encodeURIComponent(slug)}/shop/orders`;
    const headers = { 'idempotency-key': key };
    return guest
      ? this.call<ShippingOrder>('POST', '/v1/public' + path, { ...body, ...guest }, undefined, {
          ...headers,
          accept: 'application/vnd.beauty.ticket+json',
        })
      : this.authed<ShippingOrder>('POST', '/v1/client' + path, body, headers);
  }

  shippingOrders(signal?: AbortSignal) {
    return this.authed<components['schemas']['ShippingOrders']>(
      'GET',
      '/v1/client/shop/orders',
      undefined,
      // The full ticket: the salon of a delivery and what "change the pickup" needs.
      { accept: 'application/vnd.beauty.ticket+json' },
      signal,
    );
  }

  /** Task Q3: one product of the "Sklep" tab with every salon offering it. No sign-in. */
  shopProduct(id: string, market?: MarketRead): Promise<ShopProduct> {
    const query = market?.country ? `?country=${encodeURIComponent(market.country)}` : '';
    return this.call<ShopProduct>(
      'GET',
      `/v1/public/shop/products/${encodeURIComponent(id)}` + query,
      undefined,
      market ? (this.token ?? undefined) : undefined,
      {},
      market?.signal,
    );
  }

  /**
   * Task 538: "Sprawdź bon" — what is left on a gift voucher of this salon, by the code from the
   * voucher (letter case, spaces and dashes do not matter). No sign-in; unknown code → 404.
   */
  voucherBalance(slug: string, code: string): Promise<PublicGiftVoucher> {
    return this.call<PublicGiftVoucher>(
      'GET',
      `/v1/public/locations/${encodeURIComponent(slug)}/gift-vouchers/${encodeURIComponent(code.trim())}`,
    );
  }

  /**
   * Specialists who do the service at the price, place and time asked for. POST keeps the phone's
   * place out of the address. No sign-in and no cache: free times change by the minute.
   */
  searchOffers(query: OfferQuery, locale: Locale, signal?: AbortSignal): Promise<OfferSearch> {
    return this.call<OfferSearch>(
      'POST',
      '/v1/public/offers/search',
      query,
      undefined,
      { 'accept-language': locale },
      signal,
    );
  }

  /** While typing: services, specialists and salons. */
  suggestions(q: string, locale: Locale, signal?: AbortSignal): Promise<Suggestions> {
    return this.call<Suggestions>(
      'POST',
      '/v1/public/offers/suggestions',
      { q },
      undefined,
      { 'accept-language': locale },
      signal,
    );
  }

  /** A salon's page: address, description, hours, price list, specialists. No sign-in. */
  salon(slug: string, options?: PublicReadOptions): Promise<PublicLocation> {
    return this.cachedPublic<PublicLocation>(
      `/v1/public/locations/${encodeURIComponent(slug)}`,
      options,
    );
  }

  /**
   * Task 212: reviews on the salon page, newest first, 20 at a time (165b; the salon's answers —
   * 211). No sign-in and no client data. `enabled: false` while the salon does not collect them.
   */
  salonReviews(
    slug: string,
    query: { staffId?: string; before?: string; rating?: number } = {},
  ): Promise<PublicReviews> {
    const params = new URLSearchParams();
    if (query.staffId) params.set('staffId', query.staffId);
    // Task 381: only the reviews with this many stars.
    if (query.rating) params.set('rating', String(query.rating));
    if (query.before) params.set('before', query.before);
    const q = params.toString();
    return this.call<PublicReviews>(
      'GET',
      `/v1/public/locations/${encodeURIComponent(slug)}/reviews${q ? `?${q}` : ''}`,
    );
  }

  /** Task 120: "Wolne dziś" — the specialists who can still be booked today. No sign-in. */
  freeToday(slug: string, options?: PublicReadOptions): Promise<PublicFreeToday> {
    return this.cachedPublic<PublicFreeToday>(
      `/v1/public/locations/${encodeURIComponent(slug)}/free-today`,
      options,
    );
  }

  /**
   * A specialist's own page. `who` is the end of their link, an earlier one or their id: whoever
   * left still has a page that names the others.
   */
  specialist(slug: string, who: string, options?: PublicReadOptions): Promise<SpecialistPage> {
    return this.cachedPublic<SpecialistPage>(
      `/v1/public/locations/${encodeURIComponent(slug)}/specialists/${encodeURIComponent(who)}`,
      options,
    );
  }

  /** The salon's nearest free time, for the service booked there most; `nearest: null` = none. */
  nearestTime(slug: string, options?: PublicReadOptions): Promise<NearestTime> {
    return this.cachedPublic<NearestTime>(
      `/v1/public/locations/${encodeURIComponent(slug)}/nearest-time`,
      options,
    );
  }

  /** "Favourite salons" of the signed-in client, newest first (public salon data only). */
  favorites(): Promise<ClientFavorites> {
    return this.authed<ClientFavorites>('GET', '/v1/client/favorites');
  }

  /** Saves a salon to the favourites; saving it again changes nothing. */
  addFavorite(slug: string): Promise<void> {
    return this.authed<void>('PUT', `/v1/client/favorites/${encodeURIComponent(slug)}`);
  }

  /** Takes a salon off the favourites (no error when it is not there). */
  removeFavorite(slug: string): Promise<void> {
    return this.authed<void>('DELETE', `/v1/client/favorites/${encodeURIComponent(slug)}`);
  }

  /** "Favourite specialists", newest first, with the nearest free time of each. */
  favoriteSpecialists(): Promise<components['schemas']['FavoriteSpecialists']> {
    return this.authed('GET', '/v1/client/favorite-specialists');
  }

  /** The heart only saves: nobody is told and no notification is turned on. */
  addFavoriteSpecialist(staffId: string): Promise<void> {
    return this.authed<void>(
      'PUT',
      `/v1/client/favorite-specialists/${encodeURIComponent(staffId)}`,
    );
  }

  removeFavoriteSpecialist(staffId: string): Promise<void> {
    return this.authed<void>(
      'DELETE',
      `/v1/client/favorite-specialists/${encodeURIComponent(staffId)}`,
    );
  }

  /** "Tell me when a time opens up" for a search that found nobody. */
  searchAlerts(): Promise<components['schemas']['SearchAlerts']> {
    return this.authed('GET', '/v1/client/search-alerts');
  }

  addSearchAlert(query: NonNullable<ReturnType<typeof alertQuery>>): Promise<SearchAlert> {
    return this.authed<SearchAlert>('POST', '/v1/client/search-alerts', query);
  }

  removeSearchAlert(id: string): Promise<void> {
    return this.authed<void>('DELETE', `/v1/client/search-alerts/${encodeURIComponent(id)}`);
  }

  /** N24: the ready list of haircuts that have the typed words; `name` in the client's language. */
  invibStyles(q: string, locale: Locale, signal?: AbortSignal): Promise<{ styles: InvibStyle[] }> {
    const params = new URLSearchParams({ locale, q });
    return this.publicRead(`/v1/public/invib/styles?${params.toString()}`, signal);
  }

  /** N24: photos of works, the newest first; `next` opens the following page. */
  invibFeed(query: InvibFeedQuery & { cursor?: string }, signal?: AbortSignal): Promise<InvibFeed> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query))
      if (value !== undefined) params.set(key, String(value));
    return this.publicRead(`/v1/public/invib?${params.toString()}`, signal);
  }

  /** N24: one work; not found once it is no longer shown. */
  invibWork(
    id: string,
    locale: Locale,
    near?: { latitude: number; longitude: number } | null,
  ): Promise<InvibWork> {
    const params = new URLSearchParams({ locale });
    if (near) {
      params.set('latitude', String(near.latitude));
      params.set('longitude', String(near.longitude));
    }
    return this.publicRead(`/v1/public/invib/${encodeURIComponent(id)}?${params.toString()}`);
  }

  /** N25: photos of my visits that specialists asked to show, the newest request first. */
  invibRequests(): Promise<ClientInvibWorks> {
    return this.authed<ClientInvibWorks>('GET', '/v1/client/invib');
  }

  /** The last answer counts from this moment, also after another one. */
  answerInvib(id: string, agree: boolean): Promise<void> {
    return this.authed<void>('PUT', `/v1/client/invib/${encodeURIComponent(id)}/consent`, {
      agree,
    });
  }

  private publicRead<T>(path: string, signal?: AbortSignal): Promise<T> {
    return this.call<T>('GET', path, undefined, undefined, {}, signal);
  }

  /** N97: a complaint about a photo or a review; the same one again changes nothing. */
  report(
    body: ({ photoId: string } | { reviewId: string }) & { reason: ReportReason; text?: string },
  ): Promise<void> {
    return this.authed<void>('POST', '/v1/client/reports', body);
  }

  /** Task 51: the signed-in client's waiting lists in every salon, soonest day first. */
  waitlist(): Promise<ClientWaitlist> {
    return this.authed<ClientWaitlist>('GET', '/v1/client/waitlist');
  }

  /**
   * "Tell me when a time becomes free" for a full day, with the signed-in client's email
   * (one specialist, or any when `staffId` is left out). Asking again changes nothing.
   */
  joinWaitlist(
    slug: string,
    input: {
      serviceId: string;
      staffId?: string;
      date: string;
      name: string;
      locale: Locale;
      windowFrom?: string;
      windowTo?: string;
      autoBook?: boolean;
      phone?: string;
    },
  ): Promise<WaitlistJoined> {
    return this.authed<WaitlistJoined>(
      'POST',
      `/v1/client/waitlist/locations/${encodeURIComponent(slug)}`,
      { ...input, acceptTerms: true },
    );
  }

  respondToOffer(id: string, action: 'confirm' | 'decline', phone?: string) {
    return this.authed<ClientWaitlistEntry>(
      'POST',
      `/v1/client/waitlist/${encodeURIComponent(id)}/${action}`,
      phone ? { phone } : {},
    );
  }

  /** Leaves one waiting list (leaving twice is fine). */
  leaveWaitlist(id: string): Promise<ClientWaitlistEntry> {
    return this.authed<ClientWaitlistEntry>(
      'POST',
      `/v1/client/waitlist/${encodeURIComponent(id)}/cancel`,
    );
  }

  private async forget(): Promise<void> {
    this.token = null;
    this.sessionVersion++;
    await this.store.set(null);
  }

  /** A signed-in call; a session the server no longer accepts signs out on this phone. */
  private async authed<T>(
    method: string,
    path: string,
    body?: JsonBody,
    extraHeaders: Record<string, string> = {},
    signal?: AbortSignal,
  ): Promise<T> {
    const session = this.sessionId;
    if (!this.token) throw new ApiError(401, 'Not signed in');
    try {
      return await this.call<T>(method, path, body, this.token, extraHeaders, signal);
    } catch (error) {
      if (
        !signal?.aborted &&
        session === this.sessionId &&
        error instanceof ApiError &&
        error.status === 401
      )
        await this.forget();
      throw error;
    }
  }

  private usePublicLocale(locale: Locale) {
    if (locale !== this.publicLocale) {
      this.publicCache.clear();
      this.publicLocale = locale;
    }
  }

  private async cachedPublic<T>(path: string, options?: PublicReadOptions): Promise<T> {
    // Callers outside the discovery screens keep their existing freshness policy.
    if (!options) return this.call<T>('GET', path);
    const { signal, locale, refresh } = options;
    if (signal?.aborted) throw new Error('Request aborted');
    this.usePublicLocale(locale);
    const cached = this.publicCache.get(path);
    if (!refresh && cached && cached.expires > Date.now()) return cached.value as T;

    // Each reader owns its signal. Only the latest request for this key can populate the cache.
    const entry: { value?: T; expires: number } = { expires: 0 };
    this.publicCache.delete(path);
    this.publicCache.set(path, entry);
    if (this.publicCache.size > PUBLIC_CACHE_LIMIT) {
      const oldest = this.publicCache.keys().next().value;
      if (oldest !== undefined) this.publicCache.delete(oldest);
    }
    try {
      const value = await this.call<T>(
        'GET',
        path,
        undefined,
        undefined,
        { 'accept-language': locale },
        signal,
      );
      if (signal?.aborted) throw new Error('Request aborted');
      if (value == null) throw new ApiError(502, 'Empty public response');
      entry.value = value;
      entry.expires = Date.now() + PUBLIC_CACHE_TTL_MS;
      return value;
    } catch (error) {
      if (this.publicCache.get(path) === entry) this.publicCache.delete(path);
      throw error;
    }
  }

  private async call<T>(
    method: string,
    path: string,
    body?: JsonBody,
    token?: string,
    extraHeaders: Record<string, string> = {},
    signal?: AbortSignal,
  ): Promise<T> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      'accept-language': body?.locale ?? requestLocale,
      ...extraHeaders,
    };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await this.fetchFn(`${this.baseUrl}${path}`, {
      method,
      headers,
      signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return this.answer<T>(res);
  }

  private async answer<T>(res: Response): Promise<T> {
    if (res.status === 204) return undefined as T;
    if (res.ok) {
      try {
        return (await res.json()) as T;
      } catch (error) {
        if (error instanceof TypeError || (error instanceof Error && error.name === 'AbortError')) {
          throw error;
        }
        // Some transports deliver a truncated body that fails during JSON parsing.
        throw new TypeError('Incomplete JSON response');
      }
    }

    // Even when the error body is unreadable, keep the HTTP status (e.g. 401).
    const data = await res.json().catch(() => null);
    const error = (
      data as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null
    )?.error;
    throw new ApiError(
      res.status,
      typeof error?.message === 'string' ? error.message : `HTTP ${res.status}`,
      typeof error?.code === 'string' ? error.code : undefined,
      error?.details,
      (data as { basket?: MarketBasket } | null)?.basket,
    );
  }
}
