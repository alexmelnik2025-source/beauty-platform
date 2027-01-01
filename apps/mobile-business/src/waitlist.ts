import { speakAmerican } from './americanWords';
import { clockText } from './american';
import {
  ApiError,
  type BusinessApi,
  type Locale,
  type SalonWaitlist,
  type ServiceList,
  type StaffList,
} from './api';
import { fill, type Dictionary } from './i18n';
import { timeIn } from './day';

/**
 * Task 94: "Lista oczekujących" in the business app — clients waiting for a free time on the
 * day the calendar shows (owners and managers; the server checks it too). No React Native here,
 * so it is tested in Vitest (test/waitlist.test.ts).
 */

export type WaitlistEntry = SalonWaitlist['items'][number];

/** What "+ Nowa wizyta" fills in for a waiting client: service, specialist, day and contacts. */
export interface NewVisitPreset {
  waitlistId?: string;
  serviceId: string;
  /** null = the client takes any specialist. */
  staffId: string | null;
  date: string;
  client: { name: string; phone: string; email: string };
  /** Task 223 ("Umów ponownie"): a client already in the salon's base, booked by id. */
  customer?: { id: string; name: string; phone: string | null };
  /** Task 223: the time to suggest first ("10:30"), when it is free. */
  time?: string;
  /** Opened from an empty place in the calendar: the person and time are set, not the service. */
  slot?: true;
}

// Keep missing timestamps at the end without disturbing the order of known times.
function joinTime(entry: WaitlistEntry) {
  const time = Date.parse(entry.createdAt);
  return Number.isFinite(time) ? time : Infinity;
}

// A stale duplicate must not reopen a cancelled request, offer or booking.
const statusPriority = {
  missed: 0,
  declined: 0,
  waiting: 1,
  notified: 2,
  offered: 3,
  cancelled: 4,
  booked: 5,
} satisfies Record<WaitlistEntry['status'], number>;

/** Clients waiting for this day, who asked first on top. */
export function waitlistOfDay(list: SalonWaitlist, date: string): WaitlistEntry[] {
  if (!Array.isArray(list?.items)) return [];
  const entries = new Map<string, WaitlistEntry>();
  for (const entry of list.items) {
    if (entry?.date !== date || typeof entry.id !== 'string' || !entry.id.trim()) continue;
    const priority = statusPriority[entry.status];
    if (!(priority > 0)) continue;
    const previous = entries.get(entry.id);
    if (!previous || priority > statusPriority[previous.status]) entries.set(entry.id, entry);
  }
  return [...entries.values()]
    .filter((entry) => entry.status !== 'cancelled')
    .sort((a, b) => joinTime(a) - joinTime(b));
}

/** The server can finish an offer between opening the confirmation and removing it. */
export async function removeWaitingEntry(
  api: Pick<BusinessApi, 'removeFromWaitlist'>,
  orgId: string,
  locationId: string,
  entryId: string,
): Promise<'removed' | 'gone'> {
  try {
    const result = await api.removeFromWaitlist(orgId, locationId, entryId);
    // Older servers return no body on success.
    if (result && typeof result === 'object' && 'status' in result && result.status !== 'cancelled')
      return 'gone';
    return 'removed';
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 404) return 'gone';
    throw cause;
  }
}

function waitlistTime(iso: string, timeZone: string) {
  return Number.isFinite(Date.parse(iso)) ? clockText(timeIn(iso, timeZone)) : '—';
}

/** "Czeka" or "Powiadomiony(-a) 14:05" (salon time) and "Zapisał(a) się 09:12". */
export function waitlistStatus(
  entry: Pick<WaitlistEntry, 'status' | 'notifiedAt' | 'createdAt'>,
  timeZone: string,
  w: { waiting: string; notified: string; askedAt: string },
): string {
  const asked = w.askedAt.replace('{time}', waitlistTime(entry.createdAt, timeZone));
  const state =
    (entry.status === 'notified' || entry.status === 'offered') && entry.notifiedAt
      ? w.notified.replace('{time}', waitlistTime(entry.notifiedAt, timeZone))
      : w.waiting;
  return `${state} · ${asked}`;
}

export function waitlistEntryStatus(
  entry: Pick<
    WaitlistEntry,
    'status' | 'createdAt' | 'notifiedAt' | 'offerExpiresAt' | 'offerTime'
  >,
  timeZone: string,
  w: Dictionary['waitlist'],
  words: { offered: string; booked: string },
  held: string,
): string {
  if (entry.status === 'booked') return words.booked;
  if (entry.status !== 'offered') return waitlistStatus(entry, timeZone, w);
  if (
    !entry.offerTime ||
    !entry.offerExpiresAt ||
    !Number.isFinite(Date.parse(entry.offerExpiresAt))
  )
    return held;
  return fill(words.offered, {
    time: clockText(entry.offerTime),
    until: clockText(timeIn(entry.offerExpiresAt, timeZone)),
  });
}

export const waitlistChanged = {
  pl: 'Lista oczekujących się zmieniła. Wróć do listy i sprawdź status klienta.',
  en: 'The waitlist has changed. Go back to the list and check the client’s status.',
  uk: 'Список очікування змінився. Поверніться до списку й перевірте статус клієнта.',
  ru: 'Лист ожидания изменился. Вернитесь к списку и проверьте статус клиента.',
  lt: 'Laukimo sąrašas pasikeitė. Grįžkite į sąrašą ir patikrinkite kliento būseną.',
  de: 'Die Warteliste hat sich geändert. Gehen Sie zurück zur Liste und prüfen Sie den Status des Kunden.',
  fr: 'La liste d’attente a changé. Revenez à la liste et vérifiez le statut du client.',
  es: 'La lista de espera ha cambiado. Vuelva a la lista y compruebe el estado del cliente.',
  it: 'La lista d’attesa è cambiata. Torni all’elenco e controlli lo stato del cliente.',
  pt: 'A lista de espera mudou. Volte à lista e verifique o estado do cliente.',
  lv: 'Gaidīšanas saraksts ir mainījies. Atgriezieties sarakstā un pārbaudiet klienta statusu.',
  et: 'Ootenimekiri on muutunud. Minge tagasi nimekirja ja kontrollige kliendi olekut.',
  cs: 'Čekací listina se změnila. Vraťte se na seznam a zkontrolujte stav klienta.',
  sk: 'Čakacia listina sa zmenila. Vráťte sa k zoznamu a skontrolujte stav klienta.',
  nl: 'De wachtlijst is gewijzigd. Ga terug naar de lijst en controleer de status van de klant.',
  ro: 'Lista de așteptare s-a schimbat. Reveniți la listă și verificați starea clientului.',
  bg: 'Списъкът на чакащите се промени. Върнете се към списъка и проверете статуса на клиента.',
  hr: 'Lista čekanja se promijenila. Vratite se na listu i provjerite status klijenta.',
  sl: 'Čakalni seznam se je spremenil. Vrnite se na seznam in preverite status stranke.',
  da: 'Ventelisten er ændret. Gå tilbage til listen, og tjek kundens status.',
  sv: 'Väntelistan har ändrats. Gå tillbaka till listan och kontrollera kundens status.',
  fi: 'Jonotuslista on muuttunut. Palaa listaan ja tarkista asiakkaan tila.',
  el: 'Η λίστα αναμονής άλλαξε. Επιστρέψτε στη λίστα και ελέγξτε την κατάσταση του πελάτη.',
  hu: 'A várólista megváltozott. Térjen vissza a listához, és ellenőrizze a vendég állapotát.',
} satisfies Record<Locale, string>;

export function canBookEntry(entry: WaitlistEntry) {
  return entry.status === 'waiting' || entry.status === 'notified';
}

/** The waiting client's details for the "New visit" form. */
export function presetFromEntry(entry: WaitlistEntry): NewVisitPreset {
  return {
    waitlistId: entry.id,
    serviceId: entry.serviceId,
    staffId: entry.staffId,
    date: entry.date,
    client: { name: entry.name, phone: entry.phone ?? '', email: entry.email },
  };
}

/**
 * The service and specialist the form starts with: the service only if the salon still
 * offers it; the specialist the client asked for if they can do it, otherwise the only one.
 */
export function presetChoice(
  preset: Pick<NewVisitPreset, 'serviceId' | 'staffId'>,
  services: ServiceList,
  who: (serviceId: string) => StaffList,
): { serviceId: string; staffId: string } {
  if (!services.some((s) => s.id === preset.serviceId)) return { serviceId: '', staffId: '' };
  const options = who(preset.serviceId);
  const asked = preset.staffId ? options.find((s) => s.id === preset.staffId) : undefined;
  const staffId = asked?.id ?? (options.length === 1 ? options[0]!.id : '');
  return { serviceId: preset.serviceId, staffId };
}

// Manual appointments have no server-side waitlist link. Remember confirmed saves only
// in this app session; never cancel the entry or overwrite a live server offer.
const manualBookings = new WeakMap<BusinessApi, Set<string>>();
export function rememberWaitlistBooking(api: BusinessApi, id: string) {
  const ids = manualBookings.get(api) ?? new Set<string>();
  ids.add(id);
  manualBookings.set(api, ids);
}
export function displayedEntry(api: BusinessApi, entry: WaitlistEntry): WaitlistEntry {
  return manualBookings.get(api)?.has(entry.id) && canBookEntry(entry)
    ? { ...entry, status: 'booked' }
    : entry;
}

speakAmerican(waitlistChanged, {
  es: 'La lista de espera ha cambiado. Vuelva a la lista y verifique el estado del cliente.',
});
