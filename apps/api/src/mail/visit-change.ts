import { clockParts, plainSpaces, salonTag } from '../common/usa';
import { offsetMinutes } from '../scheduling/time';
import type { Locale } from '../generated/prisma/client';
import { LOCALE_TAGS, visitLinks, type AppointmentDetails } from '../booking/booking-templates';

export interface VisitState {
  start: string;
  end: string;
  staff: string;
  service: string;
  staffId: string;
  serviceId: string;
}

export function visitState(visit: {
  startAt: Date;
  endAt: Date;
  staff: { id: string; displayName: string };
  service: { id: string; name: string };
}): VisitState {
  return {
    start: visit.startAt.toISOString(),
    end: visit.endAt.toISOString(),
    staff: visit.staff.displayName,
    service: visit.service.name,
    staffId: visit.staff.id,
    serviceId: visit.service.id,
  };
}

export function sameVisit(a: VisitState, b: VisitState) {
  return (
    a.start === b.start && a.end === b.end && a.staffId === b.staffId && a.serviceId === b.serviceId
  );
}

const words = {
  pl: ['Twoja wizyta się zmieniła', 'Pasuje', 'Nie pasuje mi'],
  en: ['Your appointment has changed', 'Works for me', 'Doesn’t work for me'],
  uk: ['Ваш візит змінено', 'Мені підходить', 'Мені не підходить'],
  ru: ['Ваша запись изменилась', 'Мне подходит', 'Мне не подходит'],
  tr: ['Randevunuz değişti', 'Bana uygun', 'Bana uygun değil'],
  sq: ['Takimi juaj ka ndryshuar', 'Më përshtatet', 'Nuk më përshtatet'],
  lt: ['Jūsų vizitas pakeistas', 'Man tinka', 'Man netinka'],
  de: ['Ihr Termin hat sich geändert', 'Passt mir', 'Passt mir nicht'],
  fr: ['Votre rendez-vous a changé', 'Cela me convient\u00a0', 'Cela ne me convient pas\u00a0'],
  es: ['Su cita ha cambiado', 'Me viene bien', 'No me viene bien'],
  it: ['L’appuntamento è cambiato', 'Mi va bene', 'Non mi va bene'],
  pt: ['A sua marcação foi alterada', 'Convém-me', 'Não me convém'],
  lv: ['Jūsu vizīte ir mainīta', 'Der', 'Man neder'],
  et: ['Teie visiit on muutunud', 'Sobib', 'Ei sobi mulle'],
  cs: ['Vaše návštěva se změnila', 'Hodí se mi', 'Nehodí se mi'],
  sk: ['Vaša návšteva sa zmenila', 'Vyhovuje mi', 'Nevyhovuje mi'],
  nl: ['Je afspraak is gewijzigd', 'Dat past', 'Dat past niet'],
  ro: ['Programarea dvs. s-a schimbat', 'Îmi convine', 'Nu îmi convine'],
  bg: ['Посещението Ви е променено', 'Удобно ми е', 'Не ми е удобно'],
  hr: ['Vaš je termin promijenjen', 'Odgovara mi', 'Ne odgovara mi'],
  sl: ['Vaš termin se je spremenil', 'Mi ustreza', 'Mi ne ustreza'],
  da: ['Din tid er ændret', 'Passer mig', 'Passer mig ikke'],
  sv: ['Din bokning har ändrats', 'Det passar', 'Passar inte'],
  fi: ['Varauksesi on muuttunut', 'Sopii', 'Ei sovi minulle'],
  el: ['Το ραντεβού σας άλλαξε', 'Με βολεύει', 'Δεν με βολεύει'],
  hu: ['Az időpontja módosult', 'Megfelel', 'Nem felel meg'],
} as const satisfies Record<Locale, readonly [string, string, string]>;

/** "Your appointment has changed" — the email's subject, also the push title. */
export function visitChangeTitle(locale: Locale): string {
  return words[locale][0];
}

export function renderVisitChange(
  locale: Locale,
  before: VisitState,
  after: VisitState,
  timezone: string,
  manageLink: string,
  details: Pick<AppointmentDetails, 'salonName' | 'address' | 'calendarLink'>,
) {
  const [subject, yes, no] = words[locale];
  const tag = salonTag(LOCALE_TAGS[locale], timezone);
  const range = new Intl.DateTimeFormat(tag, {
    timeZone: timezone,
    dateStyle: 'long',
    timeStyle: 'short',
    // Albanian would otherwise get a 12-hour clock, unlike in every other letter.
    ...(!tag.endsWith('-US') && { hourCycle: 'h23' as const }),
  });
  // During a clock change, different instants can have the same local time.
  const offsets = [before.start, before.end, after.start, after.end].map((time) =>
    offsetMinutes(Date.parse(time), timezone),
  );
  const withOffset =
    new Set(offsets).size > 1
      ? new Intl.DateTimeFormat(tag, {
          timeZone: timezone,
          year: 'numeric',
          month: 'long',
          day: 'numeric',
          ...clockParts(tag),
          timeZoneName: 'shortOffset',
        })
      : null;
  const describe = (state: VisitState) => {
    const start = new Date(state.start);
    const end = new Date(state.end);
    const time = withOffset
      ? `${withOffset.format(start)} – ${withOffset.format(end)}`
      : range.formatRange(start, end);
    return `${plainSpaces(time)}, ${state.staff}, ${state.service}`;
  };
  const actions = [
    { label: yes, url: `${manageLink}?action=confirm&start=${encodeURIComponent(after.start)}` },
    { label: no, url: manageLink },
  ];
  return {
    subject: `${subject} — ${details.salonName}`,
    actions,
    text:
      [
        `${describe(before)}\n→ ${describe(after)}`,
        ...actions.map((a) => `${a.label}:\n${a.url}`),
      ].join('\n\n') +
      '\n' +
      visitLinks(locale, { ...details, timeZone: timezone }, true).join('\n'),
  };
}
