import { LOCALE_TAGS } from '../booking/booking-templates';
import { clockText, salonTag } from '../common/usa';
import type { Appointment, Locale } from '../generated/prisma/client';
import type { MailMessage } from '../mail/mail.service';
import type { PrismaService } from '../prisma/prisma.service';
import { instantToLocal } from '../scheduling/time';

/**
 * AU-C8 (owner 08.12.2026): after «Nie przyszedł» the salon may send the client one e-mail
 * «Umów nowy termin» with the booking link — a transactional message about the missed visit,
 * not marketing (no consent needed, no discount, no reminder series). At most one per visit.
 */
export const CLIENT_NO_SHOW_REBOOK = 'client_no_show_rebook';

export interface NoShowRebookPayload {
  appointmentId: string;
}

interface Words {
  subject: string;
  text: string;
  button: string;
}

/** The words the owner approves (the Polish text is quoted in the pull request). */
export const NO_SHOW_WORDS: Record<Locale, Words> = {
  pl: {
    subject: 'Umów nowy termin — {salon}',
    text: 'Dzień dobry {name},\n\nbyliśmy umówieni {date} o {time} ({service}), ale nie udało nam się spotkać. Rozumiemy — czasem coś wypada.\n\nJeśli chcesz, wybierz nowy, wygodny termin:\n{link}\n\nDo zobaczenia!\n{salon}',
    button: 'Umów nowy termin',
  },
  en: {
    subject: 'Book a new time — {salon}',
    text: 'Hello {name},\n\nwe had an appointment on {date} at {time} ({service}), but we did not get to meet. We understand — sometimes things come up.\n\nIf you like, choose a new time that suits you:\n{link}\n\nSee you soon!\n{salon}',
    button: 'Book a new time',
  },
  uk: {
    subject: 'Оберіть новий час — {salon}',
    text: 'Добрий день, {name}!\n\nМи домовлялися на {date} о {time} ({service}), але зустрітися не вдалося. Розуміємо — іноді щось стається.\n\nЯкщо бажаєте, оберіть новий зручний час:\n{link}\n\nДо зустрічі!\n{salon}',
    button: 'Обрати новий час',
  },
  ru: {
    subject: 'Выберите новое время — {salon}',
    text: 'Здравствуйте, {name}!\n\nМы договаривались на {date} в {time} ({service}), но встретиться не получилось. Понимаем — иногда что-то случается.\n\nЕсли хотите, выберите новое удобное время:\n{link}\n\nДо встречи!\n{salon}',
    button: 'Выбрать новое время',
  },
  tr: {
    subject: 'Yeni bir randevu alın — {salon}',
    text: 'Merhaba {name},\n\n{date} saat {time} için randevumuz vardı ({service}), ancak görüşemedik. Anlıyoruz — bazen bir şeyler çıkabilir.\n\nDilerseniz size uygun yeni bir zaman seçin:\n{link}\n\nGörüşmek üzere!\n{salon}',
    button: 'Yeni randevu al',
  },
  sq: {
    subject: 'Rezervoni një orar të ri — {salon}',
    text: 'Përshëndetje {name},\n\nkishim një takim më {date} në orën {time} ({service}), por nuk arritëm të takohemi. E kuptojmë — ndonjëherë ndodhin gjëra.\n\nNëse dëshironi, zgjidhni një orar të ri që ju përshtatet:\n{link}\n\nShihemi së shpejti!\n{salon}',
    button: 'Rezervo një orar të ri',
  },
  lt: {
    subject: 'Pasirinkite naują laiką — {salon}',
    text: 'Sveiki, {name}!\n\nBuvome susitarę {date}, {time} ({service}), bet susitikti nepavyko. Suprantame — visko pasitaiko.\n\nJei norite, pasirinkite naują patogų laiką:\n{link}\n\nIki pasimatymo!\n{salon}',
    button: 'Pasirinkti naują laiką',
  },
  de: {
    subject: 'Neuen Termin buchen – {salon}',
    text: 'Guten Tag {name},\n\nwir hatten am {date} um {time} Uhr einen Termin ({service}), haben uns aber leider nicht gesehen. Das verstehen wir – manchmal kommt etwas dazwischen.\n\nWenn Sie möchten, wählen Sie einen neuen passenden Termin:\n{link}\n\nBis bald!\n{salon}',
    button: 'Neuen Termin buchen',
  },
  fr: {
    subject: 'Choisissez un nouveau créneau — {salon}',
    text: 'Bonjour {name},\n\nNous avions rendez-vous le {date} à {time} ({service}), mais nous ne nous sommes pas vus. Nous comprenons — un imprévu peut arriver.\n\nSi vous le souhaitez, choisissez un nouveau créneau qui vous convient\u00a0:\n{link}\n\nÀ bientôt\u00a0!\n{salon}',
    button: 'Choisir un nouveau créneau',
  },
  es: {
    subject: 'Reserve una nueva cita — {salon}',
    text: 'Hola, {name}:\n\nTeníamos una cita el {date} a las {time} ({service}), pero no pudimos vernos. Lo entendemos: a veces surgen imprevistos.\n\nSi lo desea, elija una nueva hora que le venga bien:\n{link}\n\n¡Hasta pronto!\n{salon}',
    button: 'Reservar una nueva cita',
  },
  it: {
    subject: 'Prenoti un nuovo appuntamento — {salon}',
    text: 'Buongiorno {name},\n\navevamo un appuntamento il {date} alle {time} ({service}), ma non siamo riusciti a vederci. Capiamo: a volte capita un imprevisto.\n\nSe lo desidera, scelga un nuovo orario comodo per Lei:\n{link}\n\nA presto!\n{salon}',
    button: 'Scegli un nuovo orario',
  },
  pt: {
    subject: 'Escolha um novo horário — {salon}',
    text: 'Olá, {name}!\n\nTínhamos uma marcação a {date} às {time} ({service}), mas não nos chegámos a encontrar. Compreendemos — por vezes surgem imprevistos.\n\nSe quiser, escolha um novo horário que lhe dê jeito:\n{link}\n\nAté breve!\n{salon}',
    button: 'Escolher um novo horário',
  },
  lv: {
    subject: 'Rezervējiet jaunu laiku – {salon}',
    text: 'Labdien, {name}!\n\nMums bija norunāta vizīte: {date}, plkst. {time} ({service}), bet satikties neizdevās. Saprotam – gadās visādi.\n\nJa vēlaties, izvēlieties jaunu, sev ērtu laiku:\n{link}\n\nUz tikšanos!\n{salon}',
    button: 'Rezervēt jaunu laiku',
  },
  et: {
    subject: 'Broneerige uus aeg – {salon}',
    text: 'Tere, {name}!\n\nTeil oli aeg broneeritud: {date} kell {time} ({service}), kuid me ei kohtunud. Mõistame – vahel tuleb midagi ette.\n\nKui soovite, valige uus sobiv aeg:\n{link}\n\nKohtumiseni!\n{salon}',
    button: 'Broneeri uus aeg',
  },
  cs: {
    subject: 'Rezervujte si nový termín — {salon}',
    text: 'Dobrý den, {name},\n\nměli jsme domluvenou návštěvu {date}, {time} ({service}), ale nakonec jsme se nesešli. Rozumíme — někdy do toho něco přijde.\n\nPokud chcete, vyberte si nový termín, který vám vyhovuje:\n{link}\n\nTěšíme se na vás!\n{salon}',
    button: 'Rezervovat nový termín',
  },
  sk: {
    subject: 'Rezervujte si nový termín – {salon}',
    text: 'Dobrý deň, {name},\n\nmali sme dohodnutý termín {date} o {time} ({service}), ale nestretli sme sa. Rozumieme – občas do toho niečo príde.\n\nAk chcete, vyberte si nový termín, ktorý vám vyhovuje:\n{link}\n\nTešíme sa na vás!\n{salon}',
    button: 'Rezervovať nový termín',
  },
  nl: {
    subject: 'Maak een nieuwe afspraak bij {salon}',
    text: 'Hallo {name},\n\nwe hadden een afspraak op {date} om {time} ({service}), maar we hebben elkaar niet gezien. Dat begrijpen we, soms komt er iets tussen.\n\nAls je wilt, kies dan een nieuwe tijd die je goed uitkomt:\n{link}\n\nTot snel!\n{salon}',
    button: 'Nieuwe afspraak maken',
  },
  ro: {
    subject: 'Alegeți o dată nouă — {salon}',
    text: 'Bună ziua, {name},\n\naveam o programare pe {date}, la {time} ({service}), dar nu am reușit să ne vedem. Înțelegem — uneori apare ceva neprevăzut.\n\nDacă doriți, alegeți o dată nouă care vă convine:\n{link}\n\nPe curând!\n{salon}',
    button: 'Alege o dată nouă',
  },
  bg: {
    subject: 'Запазете нов час — {salon}',
    text: 'Здравейте, {name},\n\nимахте запазен час на {date} в {time} ({service}), но не успяхме да се видим. Разбираме — понякога изниква нещо.\n\nАко желаете, изберете нов удобен час:\n{link}\n\nДо скоро!\n{salon}',
    button: 'Запазете нов час',
  },
  hr: {
    subject: 'Rezervirajte novi termin — {salon}',
    text: 'Dobar dan, {name},\n\nimali smo dogovoren termin {date} u {time} ({service}), ali se nismo uspjeli vidjeti. Razumijemo — ponekad nešto iskrsne.\n\nAko želite, odaberite novo vrijeme koje vam odgovara:\n{link}\n\nVidimo se!\n{salon}',
    button: 'Rezerviraj novi termin',
  },
  sl: {
    subject: 'Rezervirajte nov termin — {salon}',
    text: 'Pozdravljeni, {name},\n\ndogovorjeni smo bili za termin: {date} ob {time} ({service}), vendar se nismo srečali. Razumemo — včasih pride kaj vmes.\n\nČe želite, izberite nov termin, ki vam ustreza:\n{link}\n\nSe vidimo!\n{salon}',
    button: 'Rezerviraj nov termin',
  },
  da: {
    subject: 'Book en ny tid – {salon}',
    text: 'Hej {name}\n\nVi havde en aftale {date} kl. {time} ({service}), men vi fik desværre ikke set hinanden. Det forstår vi godt – nogle gange kommer der noget i vejen.\n\nHvis du har lyst, kan du vælge en ny tid, der passer dig:\n{link}\n\nVi ses!\n{salon}',
    button: 'Book en ny tid',
  },
  sv: {
    subject: 'Boka en ny tid – {salon}',
    text: 'Hej {name}!\n\nVi hade en tid bokad {date} kl. {time} ({service}), men vi fick aldrig träffas. Vi förstår – ibland kommer något emellan.\n\nOm du vill kan du välja en ny tid som passar dig:\n{link}\n\nVi ses!\n{salon}',
    button: 'Boka en ny tid',
  },
  fi: {
    subject: 'Varaa uusi aika – {salon}',
    text: 'Hei {name},\n\nsinulla oli meille aika {date} klo {time} ({service}), mutta emme nähneet. Ymmärrämme – joskus tulee esteitä.\n\nJos haluat, valitse uusi sinulle sopiva aika:\n{link}\n\nNähdään!\n{salon}',
    button: 'Varaa uusi aika',
  },
  el: {
    subject: 'Κλείστε νέο ραντεβού — {salon}',
    text: 'Γεια σας, {name},\n\nείχαμε ραντεβού στις {date}, ώρα {time} ({service}), αλλά δεν καταφέραμε να βρεθούμε. Το καταλαβαίνουμε — καμιά φορά κάτι τυχαίνει.\n\nΑν θέλετε, επιλέξτε μια νέα ώρα που σας βολεύει:\n{link}\n\nΤα λέμε σύντομα!\n{salon}',
    button: 'Κλείστε νέο ραντεβού',
  },
  hu: {
    subject: 'Foglaljon új időpontot – {salon}',
    text: 'Kedves {name}!\n\nIdőpontja volt nálunk: {date}, {time} ({service}), de sajnos nem találkoztunk. Megértjük – néha közbejön valami.\n\nHa szeretné, válasszon egy új, Önnek megfelelő időpontot:\n{link}\n\nViszontlátásra!\n{salon}',
    button: 'Új időpont foglalása',
  },
};

function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all);
}

/** 2026-12-10 → 10.12.2026 (every client language reads this form, except in the USA). */
const dotted = (date: string) => `${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)}`;

export function renderNoShowRebook(
  locale: Locale,
  v: {
    name: string;
    date: string;
    time: string;
    timeZone: string;
    service: string;
    salon: string;
    link: string;
  },
): { subject: string; text: string; button: string } {
  const w = NO_SHOW_WORDS[locale];
  const tag = LOCALE_TAGS[locale];
  const values = {
    ...v,
    date: salonTag(tag, v.timeZone).endsWith('-US')
      ? `${v.date.slice(5, 7)}/${v.date.slice(8, 10)}/${v.date.slice(0, 4)}`
      : dotted(v.date),
    time: clockText(v.time, tag, v.timeZone),
  };
  return { subject: fill(w.subject, values), text: fill(w.text, values), button: w.button };
}

/** Check again at delivery because the client can book while the offer is queued. */
export async function canOfferRebooking(
  prisma: PrismaService,
  visit: Pick<Appointment, 'status' | 'locationId' | 'serviceId' | 'customerId' | 'startAt'> & {
    customer: { email: string | null; anonymizedAt: Date | null } | null;
  },
): Promise<boolean> {
  if (
    visit.status !== 'no_show' ||
    !visit.customerId ||
    !visit.customer?.email ||
    visit.customer.anonymizedAt
  )
    return false;
  const replacement = await prisma.appointment.findFirst({
    where: {
      locationId: visit.locationId,
      customerId: visit.customerId,
      serviceId: visit.serviceId,
      status: 'confirmed',
      createdAt: { gte: visit.startAt },
      startAt: { gt: new Date() },
    },
    select: { id: true },
  });
  return !replacement;
}

/**
 * Built when it is sent: nothing when the visit is no longer «Nie przyszedł» (corrected
 * meanwhile), the client has no e-mail or asked to remove their data.
 */
export async function noShowRebookMail(
  prisma: PrismaService,
  config: { APP_WEB_URL: string },
  payload: NoShowRebookPayload,
): Promise<MailMessage[] | null> {
  const visit = await prisma.appointment.findUnique({
    where: { id: payload.appointmentId },
    include: {
      customer: true,
      service: { select: { name: true } },
      location: { select: { name: true, slug: true, timezone: true, email: true } },
    },
  });
  if (!visit?.customer?.email || !(await canOfferRebooking(prisma, visit))) return null;
  const customer = visit.customer;
  const locale = customer.locale;
  const local = instantToLocal(visit.startAt.getTime(), visit.location.timezone);
  const query = new URLSearchParams({ service: visit.serviceId, staff: visit.staffId });
  const link = `${config.APP_WEB_URL}/${locale}/b/${visit.location.slug}?${query}`;
  const mail = renderNoShowRebook(locale, {
    name: customer.name,
    date: local.date,
    time: local.time,
    timeZone: visit.location.timezone,
    service: visit.service.name,
    salon: visit.location.name,
    link,
  });
  return [
    {
      to: visit.customer.email,
      subject: mail.subject,
      text: mail.text,
      actions: [{ label: mail.button, url: link }],
      lang: locale,
      senderName: visit.location.name,
      ...(visit.location.email ? { replyTo: visit.location.email } : {}),
    },
  ];
}
