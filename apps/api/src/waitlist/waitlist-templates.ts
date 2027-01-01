import { LOCALE_TAGS } from '../booking/booking-templates';
import type { Locale } from '../generated/prisma/client';

/** What the waiting-list emails say: the salon, the service, the day, the specialist (if chosen). */
export interface WaitlistDetails {
  salonName: string;
  serviceName: string;
  /** null = any specialist. */
  staffName: string | null;
  /** YYYY-MM-DD in the salon's time zone. */
  date: string;
  /** Owner 08.12.2026: "12:00–19:00" when the client waits only for those hours. */
  window?: string | null;
}

interface Words {
  joinedSubject: string;
  joined: (what: string, day: string) => string;
  /**
   * Owner 08.12.2026: said instead of "we will write" when a freed time is held for the client
   * to confirm (no silent booking).
   */
  joinedHold: (minutes: number) => string;
  freeSubject: string;
  free: (what: string, day: string, times: string) => string;
  at: (name: string) => string;
  book: string;
  leave: string;
  /** Said once, at the end of every waiting-list email. */
  once: string;
  /** Task 164: a time is held for the client for `minutes`. */
  offerSubject: string;
  offer: (what: string, day: string, time: string, minutes: number) => string;
  answer: string;
  next: string;
}

// Offer delivery can be delayed, so the remaining duration can be any whole minute.
function minuteUnit(locale: Locale, minutes: number, one: string, many: string, few = many) {
  const form = new Intl.PluralRules(LOCALE_TAGS[locale]).select(minutes);
  return form === 'one' ? one : form === 'few' ? few : many;
}

const WORDS: Record<Locale, Words> = {
  pl: {
    joinedSubject: 'Jesteś na liście oczekujących',
    joinedHold: (m) =>
      `Gdy zwolni się termin, przytrzymamy go dla Ciebie przez ${m} minut — wystarczy go potwierdzić w aplikacji lub w e-mailu.`,
    joined: (what, day) =>
      `Zapisaliśmy Cię na listę oczekujących: ${what}, ${day}. Gdy zwolni się termin, napiszemy do Ciebie.`,
    freeSubject: 'Zwolnił się termin',
    free: (what, day, times) =>
      `Zwolnił się termin: ${what}, ${day}. Wolne godziny: ${times}. Kto pierwszy, ten lepszy.`,
    at: (name) => `u ${name}`,
    book: 'Zarezerwuj',
    leave: 'Nie chcesz już czekać? Wypisz się z listy',
    once: 'Napiszemy tylko raz.',
    offerSubject: 'Termin czeka na Ciebie',
    offer: (what, day, time, minutes) =>
      `Zwolnił się termin: ${what}, ${day}, godz. ${time}. Trzymamy go dla Ciebie przez ${minutes} ${minuteUnit('pl', minutes, 'minutę', 'minut', 'minuty')}.`,
    answer: 'Potwierdź lub odmów',
    next: 'Jeśli nie odpowiesz, zaproponujemy go następnej osobie z listy.',
  },
  uk: {
    joinedSubject: 'Ви в листі очікування',
    joinedHold: (m) =>
      `Щойно звільниться час, ми притримаємо його для вас ${m} хвилин — достатньо підтвердити його в застосунку або в листі.`,
    joined: (what, day) =>
      `Ми записали вас у лист очікування: ${what}, ${day}. Щойно звільниться час, ми вам напишемо.`,
    freeSubject: 'Звільнився час',
    free: (what, day, times) =>
      `Звільнився час: ${what}, ${day}. Вільні години: ${times}. Хто перший — того й час.`,
    at: (name) => `у ${name}`,
    book: 'Записатися',
    leave: 'Більше не хочете чекати? Вийти зі списку',
    once: 'Ми напишемо лише один раз.',
    offerSubject: 'Час чекає на вас',
    offer: (what, day, time, minutes) =>
      `Звільнився час: ${what}, ${day}, о ${time}. Ми тримаємо його для вас ${minutes} ${minuteUnit('uk', minutes, 'хвилину', 'хвилин', 'хвилини')}.`,
    answer: 'Підтвердіть або відмовтеся',
    next: 'Якщо ви не відповісте, ми запропонуємо його наступній людині зі списку.',
  },
  ru: {
    joinedSubject: 'Вы в листе ожидания',
    joinedHold: (m) =>
      `Как только освободится время, мы придержим его для вас ${m} минут — достаточно подтвердить его в приложении или в письме.`,
    joined: (what, day) =>
      `Мы записали вас в лист ожидания: ${what}, ${day}. Как только освободится время, мы вам напишем.`,
    freeSubject: 'Освободилось время',
    free: (what, day, times) =>
      `Освободилось время: ${what}, ${day}. Свободные часы: ${times}. Кто первый — того и время.`,
    at: (name) => `у ${name}`,
    book: 'Записаться',
    leave: 'Больше не хотите ждать? Выйти из списка',
    once: 'Мы напишем только один раз.',
    offerSubject: 'Время ждёт вас',
    offer: (what, day, time, minutes) =>
      `Освободилось время: ${what}, ${day}, в ${time}. Мы держим его для вас ${minutes} ${minuteUnit('ru', minutes, 'минуту', 'минут', 'минуты')}.`,
    answer: 'Подтвердите или откажитесь',
    next: 'Если вы не ответите, мы предложим его следующему человеку из списка.',
  },
  en: {
    joinedSubject: 'You are on the waiting list',
    joinedHold: (m) =>
      `When a time frees up, we will hold it for you for ${m} minutes — just confirm it in the app or the email.`,
    joined: (what, day) =>
      `You are on the waiting list: ${what}, ${day}. We will write to you when a time becomes free.`,
    freeSubject: 'A time has become free',
    free: (what, day, times) =>
      `A time has become free: ${what}, ${day}. Free times: ${times}. First come, first served.`,
    at: (name) => `with ${name}`,
    book: 'Book',
    leave: 'No longer want to wait? Leave the list',
    once: 'We write only once.',
    offerSubject: 'A time is waiting for you',
    offer: (what, day, time, minutes) =>
      `A time has become free: ${what}, ${day}, at ${time}. We are holding it for you for ${minutes} ${minuteUnit('en', minutes, 'minute', 'minutes')}.`,
    answer: 'Take it or say no',
    next: 'If you do not answer, we will offer it to the next person on the list.',
  },
  tr: {
    joinedSubject: 'Bekleme listesindesiniz',
    joinedHold: (m) =>
      `Bir saat boşalınca onu ${m} dakika boyunca sizin için tutacağız — uygulamada veya e-postada onaylamanız yeterli.`,
    joined: (what, day) =>
      `Sizi bekleme listesine ekledik: ${what}, ${day}. Bir saat boşaldığında size yazacağız.`,
    freeSubject: 'Bir saat boşaldı',
    free: (what, day, times) =>
      `Bir saat boşaldı: ${what}, ${day}. Boş saatler: ${times}. İlk gelen alır.`,
    at: (name) => `${name} ile`,
    book: 'Randevu al',
    leave: 'Artık beklemek istemiyor musunuz? Listeden çıkın',
    once: 'Yalnızca bir kez yazarız.',
    offerSubject: 'Bir saat sizi bekliyor',
    offer: (what, day, time, minutes) =>
      `Bir saat boşaldı: ${what}, ${day}, saat ${time}. Bu saati ${minutes} dakika boyunca sizin için tutuyoruz.`,
    answer: 'Onaylayın veya reddedin',
    next: 'Yanıt vermezseniz listedeki bir sonraki kişiye önereceğiz.',
  },
  sq: {
    joinedSubject: 'Jeni në listën e pritjes',
    joinedHold: (m) =>
      `Kur të lirohet një orar, do ta mbajmë për ju ${m} minuta — mjafton ta konfirmoni në aplikacion ose në email.`,
    joined: (what, day) =>
      `Ju shtuam në listën e pritjes: ${what}, ${day}. Kur të lirohet një orar, do t’ju shkruajmë.`,
    freeSubject: 'U lirua një orar',
    free: (what, day, times) =>
      `U lirua një orar: ${what}, ${day}. Oraret e lira: ${times}. Kush vjen i pari, e merr.`,
    at: (name) => `te ${name}`,
    book: 'Rezervo',
    leave: 'Nuk doni më të prisni? Dilni nga lista',
    once: 'Shkruajmë vetëm një herë.',
    offerSubject: 'Një orar ju pret',
    offer: (what, day, time, minutes) =>
      `U lirua një orar: ${what}, ${day}, në orën ${time}. Ua mbajmë për ${minutes} ${minuteUnit('sq', minutes, 'minutë', 'minuta')}.`,
    answer: 'Konfirmoni ose refuzoni',
    next: 'Nëse nuk përgjigjeni, do t’ia ofrojmë personit tjetër në listë.',
  },
  lt: {
    joinedSubject: 'Jūs laukiančiųjų sąraše',
    joinedHold: (m) =>
      `Kai atsilaisvins laikas, palaikysime jį Jums ${m} ${minuteUnit('lt', m, 'minutę', 'minučių', 'minutes')} — tereikės patvirtinti programėlėje arba el. laiške.`,
    joined: (what, day) =>
      `Įtraukėme Jus į laukiančiųjų sąrašą: ${what}, ${day}. Kai atsilaisvins laikas, Jums parašysime.`,
    freeSubject: 'Atsilaisvino laikas',
    free: (what, day, times) =>
      `Atsilaisvino laikas: ${what}, ${day}. Laisvi laikai: ${times}. Kas pirmesnis, tam ir atiteks.`,
    // No preposition: it would change the ending of the name.
    at: (name) => `– ${name}`,
    book: 'Rezervuoti',
    leave: 'Nebenorite laukti? Išeikite iš sąrašo',
    once: 'Parašysime tik vieną kartą.',
    offerSubject: 'Jūsų laukia laisvas laikas',
    offer: (what, day, time, minutes) =>
      `Atsilaisvino laikas: ${what}, ${day}, ${time}. Palaikysime jį Jums ${minutes} ${minuteUnit('lt', minutes, 'minutę', 'minučių', 'minutes')}.`,
    answer: 'Patvirtinkite arba atsisakykite',
    next: 'Jei neatsakysite, pasiūlysime jį kitam žmogui iš sąrašo.',
  },
  de: {
    joinedSubject: 'Sie stehen auf der Warteliste',
    joinedHold: (m) =>
      `Sobald ein Termin frei wird, halten wir ihn ${m} ${minuteUnit('de', m, 'Minute', 'Minuten')} für Sie frei — bestätigen Sie ihn einfach in der App oder in der E-Mail.`,
    joined: (what, day) =>
      `Sie stehen auf der Warteliste: ${what}, ${day}. Sobald ein Termin frei wird, schreiben wir Ihnen.`,
    freeSubject: 'Ein Termin ist frei geworden',
    free: (what, day, times) =>
      `Ein Termin ist frei geworden: ${what}, ${day}. Freie Zeiten: ${times}. Wer zuerst kommt, mahlt zuerst.`,
    at: (name) => `bei ${name}`,
    book: 'Buchen',
    leave: 'Sie möchten nicht mehr warten? Liste verlassen',
    once: 'Wir schreiben nur einmal.',
    offerSubject: 'Ein Termin wartet auf Sie',
    offer: (what, day, time, minutes) =>
      `Ein Termin ist frei geworden: ${what}, ${day}, ${time} Uhr. Wir halten ihn ${minutes} ${minuteUnit('de', minutes, 'Minute', 'Minuten')} für Sie frei.`,
    answer: 'Bestätigen oder ablehnen',
    next: 'Wenn Sie nicht antworten, bieten wir ihn der nächsten Person auf der Liste an.',
  },
  fr: {
    joinedSubject: 'Vous êtes sur la liste d’attente',
    joinedHold: (m) =>
      `Dès qu’un créneau se libère, nous vous le gardons ${m} ${minuteUnit('fr', m, 'minute', 'minutes')} — il suffit de le confirmer dans l’application ou dans l’e-mail.`,
    joined: (what, day) =>
      `Vous êtes sur la liste d’attente\u00a0: ${what}, ${day}. Dès qu’un créneau se libère, nous vous écrirons.`,
    freeSubject: 'Un créneau s’est libéré\u00a0',
    free: (what, day, times) =>
      `Un créneau s’est libéré\u00a0: ${what}, ${day}. Heures libres\u00a0: ${times}. Premier arrivé, premier servi.`,
    at: (name) => `avec ${name}`,
    book: 'Réserver\u00a0',
    leave: 'Vous ne voulez plus attendre\u00a0? Quittez la liste\u00a0',
    once: 'Nous n’écrivons qu’une seule fois.',
    offerSubject: 'Un créneau vous attend\u00a0',
    offer: (what, day, time, minutes) =>
      `Un créneau s’est libéré\u00a0: ${what}, ${day}, à ${time}. Nous vous le gardons ${minutes} ${minuteUnit('fr', minutes, 'minute', 'minutes')}.`,
    answer: 'Confirmez ou refusez\u00a0',
    next: 'Sans réponse de votre part, nous le proposerons à la personne suivante sur la liste.',
  },
  es: {
    joinedSubject: 'Está en la lista de espera',
    joinedHold: (m) =>
      `Cuando se libere una hora, se la guardaremos durante ${m} ${minuteUnit('es', m, 'minuto', 'minutos')}: basta con confirmarla en la aplicación o en el correo.`,
    joined: (what, day) =>
      `Está en la lista de espera: ${what}, ${day}. Cuando se libere una hora, le escribiremos.`,
    freeSubject: 'Se ha liberado una hora',
    free: (what, day, times) =>
      `Se ha liberado una hora: ${what}, ${day}. Horas libres: ${times}. Por orden de llegada.`,
    at: (name) => `con ${name}`,
    book: 'Reservar',
    leave: '¿Ya no quiere esperar? Salga de la lista',
    once: 'Solo escribimos una vez.',
    offerSubject: 'Hay una hora esperándole',
    offer: (what, day, time, minutes) =>
      `Se ha liberado una hora: ${what}, ${day}, ${time}. Se la guardamos durante ${minutes} ${minuteUnit('es', minutes, 'minuto', 'minutos')}.`,
    answer: 'Confirme o rechace',
    next: 'Si no responde, se la ofreceremos a la siguiente persona de la lista.',
  },
  it: {
    joinedSubject: 'È in lista d’attesa',
    joinedHold: (m) =>
      `Quando si libera un orario, lo terremo per Lei per ${m} ${minuteUnit('it', m, 'minuto', 'minuti')}: basta confermarlo nell’app o nell’e-mail.`,
    joined: (what, day) =>
      `È in lista d’attesa: ${what}, ${day}. Quando si libera un orario, Le scriveremo.`,
    freeSubject: 'Si è liberato un orario',
    free: (what, day, times) =>
      `Si è liberato un orario: ${what}, ${day}. Orari liberi: ${times}. Chi prima arriva, prima prenota.`,
    at: (name) => `con ${name}`,
    book: 'Prenota',
    leave: 'Non vuole più aspettare? Esca dalla lista',
    once: 'Scriviamo una sola volta.',
    offerSubject: 'Un orario La aspetta',
    offer: (what, day, time, minutes) =>
      `Si è liberato un orario: ${what}, ${day}, ore ${time}. Lo teniamo per Lei per ${minutes} ${minuteUnit('it', minutes, 'minuto', 'minuti')}.`,
    answer: 'Confermi o rifiuti',
    next: 'Se non risponde, lo proporremo alla persona successiva in lista.',
  },
  pt: {
    joinedSubject: 'Está na lista de espera',
    joinedHold: (m) =>
      `Quando um horário ficar livre, guardamo-lo para si durante ${m} ${minuteUnit('pt', m, 'minuto', 'minutos')} — basta confirmá-lo na aplicação ou no e-mail.`,
    joined: (what, day) =>
      `Está na lista de espera: ${what}, ${day}. Quando um horário ficar livre, escrevemos-lhe.`,
    freeSubject: 'Ficou livre um horário',
    free: (what, day, times) =>
      `Ficou livre um horário: ${what}, ${day}. Horas livres: ${times}. Por ordem de chegada.`,
    at: (name) => `com ${name}`,
    book: 'Marcar',
    leave: 'Já não quer esperar? Saia da lista',
    once: 'Só escrevemos uma vez.',
    offerSubject: 'Há um horário à sua espera',
    offer: (what, day, time, minutes) =>
      `Ficou livre um horário: ${what}, ${day}, às ${time}. Guardamo-lo para si durante ${minutes} ${minuteUnit('pt', minutes, 'minuto', 'minutos')}.`,
    answer: 'Confirme ou recuse',
    next: 'Se não responder, vamos propô-lo à pessoa seguinte da lista.',
  },
};

function dayText(date: string, locale: Locale): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

function what(words: Words, d: WaitlistDetails): string {
  return `${d.serviceName}${d.staffName ? ` ${words.at(d.staffName)}` : ''} (${d.salonName})`;
}

/** The day, and the client's hours when they gave them: "środa, 10 grudnia, 12:00–19:00". */
function whenText(d: WaitlistDetails, locale: Locale): string {
  const day = dayText(d.date, locale);
  return d.window ? `${day}, ${d.window}` : day;
}

/** `holdMinutes` > 0: a freed time will be held for the client to confirm (owner 08.12.2026). */
export function renderWaitlistJoinedEmail(
  locale: Locale,
  d: WaitlistDetails,
  leaveLink: string,
  holdMinutes = 0,
): { subject: string; text: string } {
  const words = WORDS[locale];
  const joined = words.joined(what(words, d), whenText(d, locale));
  // The first sentence stays; "we will write" becomes "we will hold it for you to confirm".
  const lead =
    holdMinutes > 0
      ? `${joined.slice(0, joined.lastIndexOf('. ') + 1)} ${words.joinedHold(holdMinutes)}`
      : joined;
  return {
    subject: words.joinedSubject,
    text: `${lead}\n\n${words.leave}: ${leaveLink}`,
  };
}

/** `times`: the free start times, "14:30" in the salon's time zone (the first few). */
export function renderWaitlistFreeEmail(
  locale: Locale,
  d: WaitlistDetails,
  times: string[],
  bookLink: string,
): { subject: string; text: string } {
  const words = WORDS[locale];
  return {
    subject: `${words.freeSubject}: ${d.salonName}`,
    text:
      `${words.free(what(words, d), whenText(d, locale), times.join(', '))}\n\n` +
      `${words.book}: ${bookLink}\n\n${words.once}`,
  };
}

/** Task 164: the earliest freed time is held for the client; the link takes it or says no. */
export function renderWaitlistOfferEmail(
  locale: Locale,
  d: WaitlistDetails,
  time: string,
  minutes: number,
  offerLink: string,
): { subject: string; text: string } {
  const words = WORDS[locale];
  return {
    subject: `${words.offerSubject}: ${d.salonName}`,
    text:
      `${words.offer(what(words, d), dayText(d.date, locale), time, minutes)}\n\n` +
      `${words.answer}: ${offerLink}\n\n${words.next}`,
  };
}
