import { clockText, salonTag, salonWords } from '../common/usa';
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
  timeZone: string;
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
    joinedSubject: 'Esate laukimo sąraše',
    joinedHold: (m) =>
      `Kai atsilaisvins laikas, palaikysime jį Jums ${m} ${minuteUnit('lt', m, 'minutę', 'minučių', 'minutes')} — tereikės patvirtinti programėlėje arba el. laiške.`,
    joined: (what, day) =>
      `Įtraukėme Jus į laukimo sąrašą: ${what}, ${day}. Kai atsilaisvins laikas, Jums parašysime.`,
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
      `Sobald ein Termin frei wird, halten wir ihn ${m} ${minuteUnit('de', m, 'Minute', 'Minuten')} für Sie frei – bestätigen Sie ihn einfach in der App oder in der E-Mail.`,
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
      `Se ha liberado una hora: ${what}, ${day}. Horas libres: ${times}. Será para quien reserve primero.`,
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
      `Ficou livre um horário: ${what}, ${day}. Horas livres: ${times}. Fica para quem marcar primeiro.`,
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
  lv: {
    joinedSubject: 'Jūs esat gaidīšanas sarakstā',
    joinedHold: (m) =>
      `Kad atbrīvosies laiks, paturēsim to Jums ${m} min – atliek tikai apstiprināt to lietotnē vai e-pastā.`,
    joined: (what, day) =>
      `Jūs esat gaidīšanas sarakstā: ${what}, ${day}. Kad atbrīvosies laiks, nosūtīsim e-pastu.`,
    freeSubject: 'Atbrīvojās laiks',
    free: (what, day, times) =>
      `Atbrīvojās laiks: ${what}, ${day}. Brīvie laiki: ${times}. Pasteidzieties – to saņems pirmais, kurš rezervēs.`,
    at: (name) => `speciālists: ${name}`,
    book: 'Rezervēt',
    leave: 'Vairs nevēlaties gaidīt? Izstāties no saraksta',
    once: 'Rakstīsim tikai vienu reizi.',
    offerSubject: 'Jums ir rezervēts laiks',
    offer: (what, day, time, minutes) =>
      `Atbrīvojās laiks: ${what}, ${day}, plkst. ${time}. Paturēsim to Jums ${minutes} ${minuteUnit('lv', minutes, 'minūti', 'minūtes')}.`,
    answer: 'Apstiprināt vai noraidīt',
    next: 'Ja neatbildēsiet, piedāvāsim to nākamajam sarakstā.',
  },
  et: {
    joinedSubject: 'Olete ootenimekirjas',
    joinedHold: (m) =>
      `Kui aeg vabaneb, hoiame seda teile ${m} minutit – kinnitage see lihtsalt rakenduses või e-kirjas.`,
    joined: (what, day) =>
      `Lisasime teid ootenimekirja: ${what}, ${day}. Kui aeg vabaneb, kirjutame teile.`,
    freeSubject: 'Üks aeg vabanes',
    free: (what, day, times) =>
      `Aeg vabanes: ${what}, ${day}. Vabad ajad: ${times}. Kes ees, see mees.`,
    at: (name) => `spetsialist: ${name}`,
    book: 'Broneeri',
    leave: 'Kas te ei soovi enam oodata? Lahkuge nimekirjast',
    once: 'Kirjutame ainult ühe korra.',
    offerSubject: 'Aeg ootab teid',
    offer: (what, day, time, minutes) =>
      `Aeg vabanes: ${what}, ${day} kell ${time}. Hoiame seda teile veel ${minutes} ${minuteUnit('et', minutes, 'minut', 'minutit')}.`,
    answer: 'Kinnitage või keelduge',
    next: 'Kui te ei vasta, pakume seda nimekirjas järgmisele.',
  },
  cs: {
    joinedSubject: 'Jste na čekací listině',
    joinedHold: (m) =>
      `Když se uvolní termín, podržíme vám ho ${m} ${minuteUnit('cs', m, 'minutu', 'minut', 'minuty')} — stačí ho potvrdit v aplikaci nebo v e-mailu.`,
    joined: (what, day) =>
      `Zapsali jsme vás na čekací listinu: ${what}, ${day}. Jakmile se uvolní termín, napíšeme vám.`,
    freeSubject: 'Uvolnil se termín',
    free: (what, day, times) =>
      `Uvolnil se termín: ${what}, ${day}. Volné časy: ${times}. Kdo dřív přijde, ten dřív bere.`,
    at: (name) => `specialista: ${name}`,
    book: 'Rezervovat',
    leave: 'Už nechcete čekat? Odejděte z listiny',
    once: 'Napíšeme jen jednou.',
    offerSubject: 'Čeká na vás termín',
    offer: (what, day, time, minutes) =>
      `Uvolnil se termín: ${what}, ${day}, ${time}. Držíme vám ho ${minutes} ${minuteUnit('cs', minutes, 'minutu', 'minut', 'minuty')}.`,
    answer: 'Potvrdit nebo odmítnout',
    next: 'Pokud neodpovíte, nabídneme ho další osobě na listině.',
  },
  sk: {
    joinedSubject: 'Ste na čakacej listine',
    joinedHold: (m) =>
      `Keď sa uvoľní termín, podržíme vám ho ${m} ${minuteUnit('sk', m, 'minútu', 'minút', 'minúty')} – stačí ho potvrdiť v aplikácii alebo v e-maile.`,
    joined: (what, day) =>
      `Zapísali sme vás na čakaciu listinu: ${what}, ${day}. Keď sa uvoľní termín, napíšeme vám.`,
    freeSubject: 'Uvoľnil sa termín',
    free: (what, day, times) =>
      `Uvoľnil sa termín: ${what}, ${day}. Voľné časy: ${times}. Kto prv príde, ten prv melie.`,
    at: (name) => `– špecialista: ${name}`,
    book: 'Rezervovať',
    leave: 'Nechcete už čakať? Odhlásiť sa z listiny',
    once: 'Napíšeme len raz.',
    offerSubject: 'Čaká na vás termín',
    offer: (what, day, time, minutes) =>
      `Uvoľnil sa termín: ${what}, ${day} o ${time}. Držíme vám ho ${minutes} ${minuteUnit('sk', minutes, 'minútu', 'minút', 'minúty')}.`,
    answer: 'Potvrdiť alebo odmietnuť',
    next: 'Ak neodpoviete, ponúkneme ho ďalšej osobe zo zoznamu.',
  },
  nl: {
    joinedSubject: 'Je staat op de wachtlijst',
    joinedHold: (m) =>
      `Komt er een plek vrij, dan houden we die ${m} ${minuteUnit('nl', m, 'minuut', 'minuten')} voor je vast. Bevestig hem in de app of in de e-mail.`,
    joined: (what, day) =>
      `Je staat op de wachtlijst: ${what}, ${day}. Zodra er een plek vrijkomt, laten we het je weten.`,
    freeSubject: 'Er is een plek vrijgekomen',
    free: (what, day, times) =>
      `Er is een plek vrijgekomen: ${what}, ${day}. Vrije tijden: ${times}. Wie het eerst komt, het eerst maalt.`,
    at: (name) => `bij ${name}`,
    book: 'Boeken',
    leave: 'Wil je niet meer wachten? Haal me van de lijst',
    once: 'We sturen dit bericht maar één keer.',
    offerSubject: 'Er is een plek voor je',
    offer: (what, day, time, minutes) =>
      `Er is een plek vrijgekomen: ${what}, ${day}, om ${time}. We houden hem ${minutes} ${minuteUnit('nl', minutes, 'minuut', 'minuten')} voor je vast.`,
    answer: 'Bevestigen of afslaan',
    next: 'Als je niet reageert, bieden we de plek aan de volgende op de lijst aan.',
  },
  ro: {
    joinedSubject: 'Sunteți pe lista de așteptare',
    joinedHold: (m) =>
      `Când se eliberează o oră, v-o păstrăm ${m} ${minuteUnit('ro', m, 'minut', 'de minute', 'minute')} — o confirmați în aplicație sau din e-mail.`,
    joined: (what, day) =>
      `Sunteți pe lista de așteptare: ${what}, ${day}. Când se eliberează o oră, vă scriem.`,
    freeSubject: 'S-a eliberat o oră',
    free: (what, day, times) =>
      `S-a eliberat o oră: ${what}, ${day}. Ore libere: ${times}. Primul venit, primul servit.`,
    at: (name) => `la ${name}`,
    book: 'Rezervă',
    leave: 'Nu mai doriți să așteptați? Ieșiți din listă',
    once: 'Vă scriem o singură dată.',
    offerSubject: 'O oră liberă vă așteaptă',
    offer: (what, day, time, minutes) =>
      `S-a eliberat o oră: ${what}, ${day}, ora ${time}. V-o păstrăm ${minutes} ${minuteUnit('ro', minutes, 'minut', 'de minute', 'minute')}.`,
    answer: 'Confirmați sau refuzați',
    next: 'Dacă nu răspundeți, o oferim următoarei persoane din listă.',
  },
  bg: {
    joinedSubject: 'Вие сте в списъка на чакащите',
    joinedHold: (m) =>
      `Когато се освободи час, ще го пазим за Вас ${m} ${minuteUnit('bg', m, 'минута', 'минути')} — достатъчно е да го потвърдите в приложението или от имейла.`,
    joined: (what, day) =>
      `Записахме Ви в списъка на чакащите: ${what}, ${day}. Когато се освободи час, ще Ви пишем.`,
    freeSubject: 'Освободи се час',
    free: (what, day, times) =>
      `Освободи се час: ${what}, ${day}. Свободни часове: ${times}. Часът е за първия, който го запази.`,
    at: (name) => `при ${name}`,
    book: 'Запазете час',
    leave: 'Не искате да чакате повече? Отпишете се от списъка',
    once: 'Ще Ви пишем само веднъж.',
    offerSubject: 'Чака Ви свободен час',
    offer: (what, day, time, minutes) =>
      `Освободи се час: ${what}, ${day}, ${time}. Пазим го за Вас ${minutes} ${minuteUnit('bg', minutes, 'минута', 'минути')}.`,
    answer: 'Потвърдете или откажете',
    next: 'Ако не отговорите, ще го предложим на следващия в списъка.',
  },
  hr: {
    joinedSubject: 'Na listi čekanja ste',
    joinedHold: (m) =>
      `Kad se oslobodi termin, čuvat ćemo ga za vas ${m} ${minuteUnit('hr', m, 'minutu', 'minuta', 'minute')} — samo ga potvrdite u aplikaciji ili u e-mailu.`,
    joined: (what, day) =>
      `Upisali smo vas na listu čekanja: ${what}, ${day}. Kad se oslobodi termin, javit ćemo vam.`,
    freeSubject: 'Oslobodio se termin',
    free: (what, day, times) =>
      `Oslobodio se termin: ${what}, ${day}. Slobodna vremena: ${times}. Tko se prvi javi, dobiva ga.`,
    at: (name) => `djelatnik: ${name}`,
    book: 'Rezerviraj',
    leave: 'Ne želite više čekati? Napustite listu',
    once: 'Javit ćemo se samo jednom.',
    offerSubject: 'Termin čeka na vas',
    offer: (what, day, time, minutes) =>
      `Oslobodio se termin: ${what}, ${day}, u ${time}. Čuvamo ga za vas ${minutes} ${minuteUnit('hr', minutes, 'minutu', 'minuta', 'minute')}.`,
    answer: 'Potvrdi ili odbij',
    next: 'Ako ne odgovorite, ponudit ćemo ga sljedećoj osobi na listi.',
  },
  sl: {
    joinedSubject: 'Ste na čakalnem seznamu',
    joinedHold: (m) =>
      `Ko se sprosti termin, ga ${m} min zadržimo za vas — potrdite ga v aplikaciji ali v e-pošti.`,
    joined: (what, day) =>
      `Ste na čakalnem seznamu: ${what}, ${day}. Ko se sprosti termin, vam pišemo.`,
    freeSubject: 'Sprostil se je termin',
    free: (what, day, times) =>
      `Sprostil se je termin: ${what}, ${day}. Proste ure: ${times}. Kdor prej pride, prej melje.`,
    at: (name) => `izvajalec: ${name}`,
    book: 'Rezerviraj',
    leave: 'Ne želite več čakati? Zapustite seznam',
    once: 'Pišemo samo enkrat.',
    offerSubject: 'Termin čaka na vas',
    offer: (what, day, time, minutes) =>
      `Sprostil se je termin: ${what}, ${day} ob ${time}. Za vas ga zadržujemo ${minutes} min.`,
    answer: 'Potrdi ali zavrni',
    next: 'Če ne odgovorite, ga ponudimo naslednji osebi na seznamu.',
  },
  da: {
    joinedSubject: 'Du er på ventelisten',
    joinedHold: (m) =>
      `Når en tid bliver ledig, holder vi den til dig i ${m} ${minuteUnit('da', m, 'minut', 'minutter')} – bekræft den bare i appen eller i mailen.`,
    joined: (what, day) =>
      `Du er på ventelisten: ${what}, ${day}. Vi skriver til dig, når en tid bliver ledig.`,
    freeSubject: 'En tid er blevet ledig',
    free: (what, day, times) =>
      `En tid er blevet ledig: ${what}, ${day}. Ledige tider: ${times}. Først til mølle.`,
    at: (name) => `hos ${name}`,
    book: 'Book',
    leave: 'Vil du ikke vente længere? Forlad listen',
    once: 'Vi skriver kun én gang.',
    offerSubject: 'Der er en tid til dig',
    offer: (what, day, time, minutes) =>
      `En tid er blevet ledig: ${what}, ${day} kl. ${time}. Vi holder den til dig i ${minutes} ${minuteUnit('da', minutes, 'minut', 'minutter')}.`,
    answer: 'Bekræft eller sig nej tak',
    next: 'Hvis du ikke svarer, tilbyder vi den til den næste på listen.',
  },
  sv: {
    joinedSubject: 'Du står på väntelistan',
    joinedHold: (m) =>
      `När en tid blir ledig håller vi den åt dig i ${m} minuter – bekräfta den bara i appen eller i mejlet.`,
    joined: (what, day) =>
      `Vi har satt upp dig på väntelistan: ${what}, ${day}. Vi hör av oss när en tid blir ledig.`,
    freeSubject: 'En tid har blivit ledig',
    free: (what, day, times) =>
      `En tid har blivit ledig: ${what}, ${day}. Lediga tider: ${times}. Först till kvarn gäller.`,
    at: (name) => `hos ${name}`,
    book: 'Boka',
    leave: 'Vill du inte vänta längre? Lämna väntelistan',
    once: 'Vi skriver bara en gång.',
    offerSubject: 'En tid väntar på dig',
    offer: (what, day, time, minutes) =>
      `En tid har blivit ledig: ${what}, ${day}, kl. ${time}. Vi håller den åt dig i ${minutes} ${minuteUnit('sv', minutes, 'minut', 'minuter')}.`,
    answer: 'Bekräfta eller tacka nej',
    next: 'Om du inte svarar erbjuder vi tiden till nästa person på listan.',
  },
  fi: {
    joinedSubject: 'Olet jonotuslistalla',
    joinedHold: (m) =>
      `Kun aika vapautuu, pidämme sitä sinulle ${m} ${minuteUnit('fi', m, 'minuutin', 'minuuttia')} – vahvista se sovelluksessa tai sähköpostissa.`,
    joined: (what, day) =>
      `Olet jonotuslistalla: ${what}, ${day}. Kun aika vapautuu, kirjoitamme sinulle.`,
    freeSubject: 'Aika vapautui',
    free: (what, day, times) =>
      `Aika vapautui: ${what}, ${day}. Vapaat ajat: ${times}. Nopein saa ajan.`,
    at: (name) => `tekijä: ${name}`,
    book: 'Varaa',
    leave: 'Etkö halua enää jonottaa? Poistu listalta',
    once: 'Kirjoitamme vain kerran.',
    offerSubject: 'Aika odottaa sinua',
    offer: (what, day, time, minutes) =>
      `Aika vapautui: ${what}, ${day} klo ${time}. Pidämme sitä sinulle ${minutes} ${minuteUnit('fi', minutes, 'minuutin', 'minuuttia')}.`,
    answer: 'Vahvista tai hylkää',
    next: 'Jos et vastaa, tarjoamme aikaa listan seuraavalle.',
  },
  el: {
    joinedSubject: 'Είστε στη λίστα αναμονής',
    joinedHold: (m) =>
      `Μόλις ελευθερωθεί ώρα, θα την κρατήσουμε για εσάς για ${m} λεπτά — απλώς επιβεβαιώστε την στην εφαρμογή ή από το email.`,
    joined: (what, day) =>
      `Μπήκατε στη λίστα αναμονής: ${what}, ${day}. Μόλις ελευθερωθεί ώρα, θα σας γράψουμε.`,
    freeSubject: 'Ελευθερώθηκε ώρα',
    free: (what, day, times) =>
      `Ελευθερώθηκε ώρα: ${what}, ${day}. Ελεύθερες ώρες: ${times}. Προηγείται όποιος προλάβει.`,
    at: (name) => `ειδικός: ${name}`,
    book: 'Κράτηση',
    leave: 'Δεν θέλετε να περιμένετε άλλο; Έξοδος από τη λίστα',
    once: 'Θα γράψουμε μόνο μία φορά.',
    offerSubject: 'Μια ώρα σας περιμένει',
    offer: (what, day, time, minutes) =>
      `Ελευθερώθηκε ώρα: ${what}, ${day}, ${time}. Την κρατάμε για εσάς για ${minutes} ${minuteUnit('el', minutes, 'λεπτό', 'λεπτά')}.`,
    answer: 'Επιβεβαίωση ή απόρριψη',
    next: 'Αν δεν απαντήσετε, θα την προτείνουμε στον επόμενο της λίστας.',
  },
  hu: {
    joinedSubject: 'Feliratkozott a várólistára',
    joinedHold: (m) =>
      `Ha felszabadul egy időpont, ${m} percig fenntartjuk Önnek – elég megerősíteni az alkalmazásban vagy az e-mailben.`,
    joined: (what, day) =>
      `Feliratkozott a várólistára: ${what}, ${day}. Ha felszabadul egy időpont, írunk Önnek.`,
    freeSubject: 'Felszabadult egy időpont',
    free: (what, day, times) =>
      `Felszabadult egy időpont: ${what}, ${day}. Szabad időpontok: ${times}. Érkezési sorrendben foglalhatók.`,
    at: (name) => `szakember: ${name}`,
    book: 'Foglalás',
    leave: 'Már nem szeretne várni? Leiratkozás a listáról',
    once: 'Csak egyszer írunk.',
    offerSubject: 'Egy időpont Önre vár',
    offer: (what, day, time, minutes) =>
      `Felszabadult egy időpont: ${what}, ${day}, ${time}. ${minutes} ${minuteUnit('hu', minutes, 'percig', 'percig')} fenntartjuk Önnek.`,
    answer: 'Megerősítés vagy elutasítás',
    next: 'Ha nem válaszol, a listán következő személynek ajánljuk fel.',
  },
};

function dayText({ date, timeZone }: WaitlistDetails, locale: Locale): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat(salonTag(LOCALE_TAGS[locale], timeZone), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

const clock = (d: WaitlistDetails, time: string, locale: Locale) =>
  clockText(time, LOCALE_TAGS[locale], d.timeZone);

function what(words: Words, d: WaitlistDetails): string {
  return `${d.serviceName}${d.staffName ? ` ${words.at(d.staffName)}` : ''} (${d.salonName})`;
}

/** The day, and the client's hours when they gave them: "środa, 10 grudnia, 12:00–19:00". */
function whenText(d: WaitlistDetails, locale: Locale): string {
  const day = dayText(d, locale);
  return d.window
    ? `${day}, ${d.window
        .split('–')
        .map((time) => clock(d, time, locale))
        .join('–')}`
    : day;
}

/** In the USA it is a "waitlist". */
const wordsFor = (locale: Locale, timeZone: string) =>
  salonWords(WORDS, locale, timeZone, {
    en: {
      joinedSubject: 'You are on the waitlist',
      joined: (what, day) =>
        `You are on the waitlist: ${what}, ${day}. We will write to you when a time becomes free.`,
    },
  });

/** `holdMinutes` > 0: a freed time will be held for the client to confirm (owner 08.12.2026). */
export function renderWaitlistJoinedEmail(
  locale: Locale,
  d: WaitlistDetails,
  leaveLink: string,
  holdMinutes = 0,
): { subject: string; text: string } {
  const words = wordsFor(locale, d.timeZone);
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

/** "A time has become free", as a title. */
export const waitlistFreeTitle = (locale: Locale, timeZone: string): string =>
  wordsFor(locale, timeZone).freeSubject;

/** `times`: the free start times, "14:30" in the salon's time zone (the first few). */
export function renderWaitlistFreeEmail(
  locale: Locale,
  d: WaitlistDetails,
  times: string[],
  bookLink: string,
): { subject: string; text: string } {
  const words = wordsFor(locale, d.timeZone);
  return {
    subject: `${words.freeSubject}: ${d.salonName}`,
    text:
      `${words.free(what(words, d), whenText(d, locale), times.map((time) => clock(d, time, locale)).join(', '))}\n\n` +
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
  const words = wordsFor(locale, d.timeZone);
  return {
    subject: `${words.offerSubject}: ${d.salonName}`,
    text:
      `${words.offer(what(words, d), dayText(d, locale), clock(d, time, locale), minutes)}\n\n` +
      `${words.answer}: ${offerLink}\n\n${words.next}`,
  };
}
