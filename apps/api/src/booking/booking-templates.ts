import { clockParts, plainSpaces, salonTag, salonWords, type AmericanWords } from '../common/usa';
import type { Locale } from '../generated/prisma/client';
import { formatMoney } from '../common/currency';

/**
 * Booking emails in the interface languages (pl, uk, ru, en, tr, sq, lt, de, fr, es, it, pt). Polish is the reference text;
 * the other versions must be proofread by native speakers before the beta.
 */

export interface AppointmentDetails {
  salonName: string;
  address: string;
  serviceName: string;
  staffName: string;
  /** Already formatted in the salon's time zone and the reader's language. */
  when: string;
  price: string;
  customerName: string;
  customerPhone: string;
  manageLink?: string;
  reminderStart?: string;
  products?: string[];
  /** Task 20: the visit as a calendar file (.ics) to add to the phone's calendar. */
  calendarLink?: string;
  reason?: string | null;
  /** The salon's: a US salon writes in American English and Spanish. */
  timeZone?: string;
}

type Kind =
  | 'client_confirmation'
  | 'client_rescheduled'
  | 'client_cancelled'
  | 'client_reminder'
  | 'salon_new_booking'
  | 'salon_client_cancelled'
  | 'salon_client_rescheduled'
  /** Task 161b: booked by a client the cancellation guard marks; the salon has to accept it. */
  | 'client_awaiting_approval'
  | 'salon_approval_needed';

interface Words {
  subjects: Record<Kind, string>;
  intro: Record<Kind, string>;
  service: string;
  staff: string;
  when: string;
  where: string;
  price: string;
  client: string;
  manage: string;
  confirmVisit: string;
  moveVisit: string;
  cancelVisit: string;
  reservedProducts: string;
  /** "Dodaj produkt do wizyty": the salon's line about products the client chose while booking. */
  salonProducts: (list: string) => string;
  addToCalendar: string;
  /** Task 361: the maps link in the client's emails. */
  directions: string;
  reason: string;
  codeSubject: string;
  codeText: (code: string, salon: string) => string;
  /** Short: an SMS with Polish or Cyrillic letters holds 70 characters. */
  codeSms: (code: string, salon: string) => string;
}

const WORDS: Record<Locale, Words> = {
  pl: {
    confirmVisit: 'Potwierdzam wizytę',
    moveVisit: 'Zmień termin',
    cancelVisit: 'Odwołaj',
    reservedProducts: 'Czeka na Ciebie w salonie',
    salonProducts: (l) => `Klient chce kupić: ${l} — odłóż dla niego.`,
    subjects: {
      client_confirmation: 'Wizyta potwierdzona',
      client_rescheduled: 'Termin wizyty zmieniony',
      client_cancelled: 'Wizyta odwołana',
      client_reminder: 'Przypomnienie o wizycie',
      salon_new_booking: 'Nowa rezerwacja online',
      salon_client_cancelled: 'Klient odwołał wizytę',
      salon_client_rescheduled: 'Klient zmienił termin wizyty',
      client_awaiting_approval: 'Rezerwacja czeka na potwierdzenie salonu',
      salon_approval_needed: 'Rezerwacja do potwierdzenia',
    },
    intro: {
      client_confirmation: 'Twoja wizyta jest potwierdzona.',
      client_rescheduled: 'Termin Twojej wizyty został zmieniony.',
      client_cancelled: 'Twoja wizyta została odwołana.',
      client_reminder: 'Przypominamy o Twojej wizycie.',
      salon_new_booking: 'Nowa rezerwacja przez internet.',
      salon_client_cancelled: 'Klient odwołał wizytę.',
      salon_client_rescheduled: 'Klient przeniósł wizytę na nowy termin.',
      client_awaiting_approval:
        'Salon potwierdzi Twoją rezerwację — termin jest dla Ciebie zarezerwowany. Napiszemy, gdy salon ją przyjmie.',
      salon_approval_needed:
        'Klient zarezerwował wizytę online. Według zasad „Ochrona przed odwołaniami” ta wizyta czeka na potwierdzenie — przyjmij ją lub odwołaj w kalendarzu.',
    },
    service: 'Usługa',
    staff: 'Specjalista',
    when: 'Termin',
    where: 'Adres',
    price: 'Cena',
    client: 'Klient',
    manage: 'Zmień lub odwołaj wizytę',
    directions: 'Jak dojechać',
    addToCalendar: 'Dodaj do kalendarza',
    reason: 'Powód',
    codeSubject: 'Kod potwierdzenia rezerwacji',
    codeText: (code, salon) =>
      `Twój kod potwierdzenia rezerwacji w ${salon}: ${code}\n\nKod jest ważny 10 minut. Jeśli to nie Ty rezerwowałeś, zignoruj tę wiadomość.`,
    codeSms: (code, salon) => `${code} — kod rezerwacji w ${salon}. Ważny 10 min.`,
  },
  uk: {
    confirmVisit: 'Підтверджую візит',
    moveVisit: 'Перенести візит',
    cancelVisit: 'Скасувати',
    reservedProducts: 'На вас у салоні чекає',
    salonProducts: (l) => `Клієнт хоче купити: ${l} — відкладіть для нього.`,
    subjects: {
      client_confirmation: 'Візит підтверджено',
      client_rescheduled: 'Час візиту змінено',
      client_cancelled: 'Візит скасовано',
      client_reminder: 'Нагадування про візит',
      salon_new_booking: 'Новий онлайн-запис',
      salon_client_cancelled: 'Клієнт скасував візит',
      salon_client_rescheduled: 'Клієнт переніс візит',
      client_awaiting_approval: 'Запис чекає на підтвердження салону',
      salon_approval_needed: 'Запис потрібно підтвердити',
    },
    intro: {
      client_confirmation: 'Ваш візит підтверджено.',
      client_rescheduled: 'Час вашого візиту змінено.',
      client_cancelled: 'Ваш візит скасовано.',
      client_reminder: 'Нагадуємо про ваш візит.',
      salon_new_booking: 'Новий запис через інтернет.',
      salon_client_cancelled: 'Клієнт скасував візит.',
      salon_client_rescheduled: 'Клієнт переніс візит на інший час.',
      client_awaiting_approval:
        'Салон підтвердить ваш запис — час уже заброньовано для вас. Ми напишемо, коли салон його прийме.',
      salon_approval_needed:
        'Клієнт записався онлайн. За правилами «Захист від скасувань» цей візит чекає на підтвердження — підтвердіть або скасуйте його в календарі.',
    },
    service: 'Послуга',
    staff: 'Майстер',
    when: 'Час',
    where: 'Адреса',
    price: 'Ціна',
    client: 'Клієнт',
    manage: 'Змінити або скасувати візит',
    directions: 'Як дістатися',
    addToCalendar: 'Додати в календар',
    reason: 'Причина',
    codeSubject: 'Код підтвердження запису',
    codeText: (code, salon) =>
      `Ваш код підтвердження запису в ${salon}: ${code}\n\nКод дійсний 10 хвилин. Якщо ви не записувалися, проігноруйте цей лист.`,
    codeSms: (code, salon) => `${code} — код запису в ${salon}. Дійсний 10 хв.`,
  },
  ru: {
    confirmVisit: 'Подтверждаю визит',
    moveVisit: 'Перенести визит',
    cancelVisit: 'Отменить',
    reservedProducts: 'Вас ждёт в салоне',
    salonProducts: (l) => `Клиент хочет купить: ${l} — отложите для него.`,
    subjects: {
      client_confirmation: 'Запись подтверждена',
      client_rescheduled: 'Время записи изменено',
      client_cancelled: 'Запись отменена',
      client_reminder: 'Напоминание о визите',
      salon_new_booking: 'Новая онлайн-запись',
      salon_client_cancelled: 'Клиент отменил запись',
      salon_client_rescheduled: 'Клиент перенёс запись',
      client_awaiting_approval: 'Запись ждёт подтверждения салона',
      salon_approval_needed: 'Запись нужно подтвердить',
    },
    intro: {
      client_confirmation: 'Ваша запись подтверждена.',
      client_rescheduled: 'Время вашей записи изменено.',
      client_cancelled: 'Ваша запись отменена.',
      client_reminder: 'Напоминаем о вашем визите.',
      salon_new_booking: 'Новая запись через интернет.',
      salon_client_cancelled: 'Клиент отменил запись.',
      salon_client_rescheduled: 'Клиент перенёс запись на другое время.',
      client_awaiting_approval:
        'Салон подтвердит вашу запись — время уже забронировано для вас. Мы напишем, когда салон её примет.',
      salon_approval_needed:
        'Клиент записался онлайн. По правилам «Защита от отмен» этот визит ждёт подтверждения — подтвердите или отмените его в календаре.',
    },
    service: 'Услуга',
    staff: 'Мастер',
    when: 'Время',
    where: 'Адрес',
    price: 'Цена',
    client: 'Клиент',
    manage: 'Перенести или отменить запись',
    directions: 'Как добраться',
    addToCalendar: 'Добавить в календарь',
    reason: 'Причина',
    codeSubject: 'Код подтверждения записи',
    codeText: (code, salon) =>
      `Ваш код подтверждения записи в ${salon}: ${code}\n\nКод действует 10 минут. Если вы не записывались, проигнорируйте это письмо.`,
    codeSms: (code, salon) => `${code} — код записи в ${salon}. Действует 10 мин.`,
  },
  en: {
    confirmVisit: 'Confirm my visit',
    moveVisit: 'Reschedule',
    cancelVisit: 'Cancel',
    reservedProducts: 'Waiting for you at the salon',
    salonProducts: (l) => `The client wants to buy: ${l} — put it aside for them.`,
    subjects: {
      client_confirmation: 'Appointment confirmed',
      client_rescheduled: 'Appointment time changed',
      client_cancelled: 'Appointment cancelled',
      client_reminder: 'Reminder: your appointment',
      salon_new_booking: 'New online booking',
      salon_client_cancelled: 'Client cancelled an appointment',
      salon_client_rescheduled: 'Client moved an appointment',
      client_awaiting_approval: 'Your booking is waiting for the salon to confirm',
      salon_approval_needed: 'Booking to confirm',
    },
    intro: {
      client_confirmation: 'Your appointment is confirmed.',
      client_rescheduled: 'Your appointment time has changed.',
      client_cancelled: 'Your appointment has been cancelled.',
      client_reminder: 'A reminder about your appointment.',
      salon_new_booking: 'A new online booking.',
      salon_client_cancelled: 'A client cancelled their appointment.',
      salon_client_rescheduled: 'A client moved their appointment.',
      client_awaiting_approval:
        'The salon will confirm your booking — the time is held for you. We will write when the salon accepts it.',
      salon_approval_needed:
        'A client booked online. Under the cancellation protection rules this visit waits for confirmation — accept or cancel it in the calendar.',
    },
    service: 'Service',
    staff: 'Specialist',
    when: 'When',
    where: 'Address',
    price: 'Price',
    client: 'Client',
    manage: 'Change or cancel the appointment',
    directions: 'Get directions',
    addToCalendar: 'Add to calendar',
    reason: 'Reason',
    codeSubject: 'Your booking confirmation code',
    codeText: (code, salon) =>
      `Your confirmation code for ${salon}: ${code}\n\nThe code is valid for 10 minutes. If you did not make a booking, ignore this email.`,
    codeSms: (code, salon) => `${code} is your booking code for ${salon}. Valid 10 min.`,
  },
  tr: {
    confirmVisit: 'Randevumu onaylıyorum',
    moveVisit: 'Saati değiştir',
    cancelVisit: 'İptal et',
    reservedProducts: 'Salonda sizi bekleyen ürünler',
    salonProducts: (l) => `Müşteri satın almak istiyor: ${l} — onun için ayırın.`,
    subjects: {
      client_confirmation: 'Randevunuz onaylandı',
      client_rescheduled: 'Randevu saati değişti',
      client_cancelled: 'Randevu iptal edildi',
      client_reminder: 'Hatırlatma: randevunuz',
      salon_new_booking: 'Yeni online rezervasyon',
      salon_client_cancelled: 'Müşteri randevuyu iptal etti',
      salon_client_rescheduled: 'Müşteri randevuyu taşıdı',
      client_awaiting_approval: 'Rezervasyonunuz salonun onayını bekliyor',
      salon_approval_needed: 'Onaylanacak rezervasyon',
    },
    intro: {
      client_confirmation: 'Randevunuz onaylandı.',
      client_rescheduled: 'Randevunuzun saati değiştirildi.',
      client_cancelled: 'Randevunuz iptal edildi.',
      client_reminder: 'Randevunuzu hatırlatırız.',
      salon_new_booking: 'İnternetten yeni bir rezervasyon.',
      salon_client_cancelled: 'Bir müşteri randevusunu iptal etti.',
      salon_client_rescheduled: 'Bir müşteri randevusunu başka bir saate taşıdı.',
      client_awaiting_approval:
        'Salon rezervasyonunuzu onaylayacak — saat sizin için ayrıldı. Salon kabul ettiğinde size yazacağız.',
      salon_approval_needed:
        'Bir müşteri çevrimiçi randevu aldı. İptal koruması kurallarına göre bu randevu onay bekliyor — takvimde kabul edin veya iptal edin.',
    },
    service: 'Hizmet',
    staff: 'Uzman',
    when: 'Tarih ve saat',
    where: 'Adres',
    price: 'Fiyat',
    client: 'Müşteri',
    manage: 'Randevuyu değiştir veya iptal et',
    directions: 'Yol tarifi',
    addToCalendar: 'Takvime ekle',
    reason: 'Neden',
    codeSubject: 'Rezervasyon onay kodunuz',
    codeText: (code, salon) =>
      `${salon} için rezervasyon onay kodunuz: ${code}\n\nKod 10 dakika geçerlidir. Rezervasyon yapmadıysanız bu e-postayı dikkate almayın.`,
    codeSms: (code, salon) => `${code} — ${salon} rezervasyon kodunuz. 10 dk geçerli.`,
  },
  sq: {
    confirmVisit: 'Konfirmoj vizitën',
    moveVisit: 'Ndrysho orarin',
    cancelVisit: 'Anulo',
    reservedProducts: 'Të presin në sallon',
    salonProducts: (l) => `Klienti dëshiron të blejë: ${l} — lëreni mënjanë për të.`,
    subjects: {
      client_confirmation: 'Takimi u konfirmua',
      client_rescheduled: 'Ora e takimit ndryshoi',
      client_cancelled: 'Takimi u anulua',
      client_reminder: 'Kujtesë: takimi juaj',
      salon_new_booking: 'Rezervim i ri online',
      salon_client_cancelled: 'Klienti anuloi takimin',
      salon_client_rescheduled: 'Klienti e zhvendosi takimin',
      client_awaiting_approval: 'Rezervimi pret konfirmimin e sallonit',
      salon_approval_needed: "Rezervim për t'u konfirmuar",
    },
    intro: {
      client_confirmation: 'Takimi juaj është konfirmuar.',
      client_rescheduled: 'Ora e takimit tuaj ka ndryshuar.',
      client_cancelled: 'Takimi juaj është anuluar.',
      client_reminder: 'Ju kujtojmë për takimin tuaj.',
      salon_new_booking: 'Një rezervim i ri përmes internetit.',
      salon_client_cancelled: 'Një klient anuloi takimin.',
      salon_client_rescheduled: 'Një klient e zhvendosi takimin në një orë tjetër.',
      client_awaiting_approval:
        "Salloni do ta konfirmojë rezervimin tuaj — ora është mbajtur për ju. Do t'ju shkruajmë kur salloni ta pranojë.",
      salon_approval_needed:
        'Një klient rezervoi online. Sipas rregullave të mbrojtjes nga anulimet, ky takim pret konfirmim — pranojeni ose anulojeni në kalendar.',
    },
    service: 'Shërbimi',
    staff: 'Specialisti',
    when: 'Data dhe ora',
    where: 'Adresa',
    price: 'Çmimi',
    client: 'Klienti',
    manage: 'Ndryshoni ose anuloni takimin',
    directions: 'Si të arrini',
    addToCalendar: 'Shtoje në kalendar',
    reason: 'Arsyeja',
    codeSubject: 'Kodi i konfirmimit të rezervimit',
    codeText: (code, salon) =>
      `Kodi juaj i konfirmimit për ${salon}: ${code}\n\nKodi është i vlefshëm 10 minuta. Nëse nuk keni bërë rezervim, injorojeni këtë email.`,
    codeSms: (code, salon) => `${code} — kodi i rezervimit në ${salon}. I vlefshëm 10 min.`,
  },
  lt: {
    confirmVisit: 'Patvirtinti vizitą',
    moveVisit: 'Keisti laiką',
    cancelVisit: 'Atšaukti',
    reservedProducts: 'Salone Jūsų laukia',
    salonProducts: (l) => `Klientas nori įsigyti: ${l} — atidėkite jam.`,
    subjects: {
      client_confirmation: 'Vizitas patvirtintas',
      client_rescheduled: 'Vizito laikas pakeistas',
      client_cancelled: 'Vizitas atšauktas',
      client_reminder: 'Priminimas apie vizitą',
      salon_new_booking: 'Nauja internetinė rezervacija',
      salon_client_cancelled: 'Klientas atšaukė vizitą',
      salon_client_rescheduled: 'Klientas pakeitė vizito laiką',
      client_awaiting_approval: 'Rezervacija laukia salono patvirtinimo',
      salon_approval_needed: 'Rezervacija, kurią reikia patvirtinti',
    },
    intro: {
      client_confirmation: 'Jūsų vizitas patvirtintas.',
      client_rescheduled: 'Jūsų vizito laikas pakeistas.',
      client_cancelled: 'Jūsų vizitas atšauktas.',
      client_reminder: 'Primename apie Jūsų vizitą.',
      salon_new_booking: 'Nauja rezervacija internetu.',
      salon_client_cancelled: 'Klientas atšaukė vizitą.',
      salon_client_rescheduled: 'Klientas perkėlė vizitą į kitą laiką.',
      client_awaiting_approval:
        'Salonas patvirtins Jūsų rezervaciją — laikas Jums jau rezervuotas. Parašysime, kai salonas ją priims.',
      salon_approval_needed:
        'Klientas užsirezervavo vizitą internetu. Pagal apsaugos nuo atšaukimų taisykles šis vizitas laukia patvirtinimo — priimkite arba atšaukite jį kalendoriuje.',
    },
    service: 'Paslauga',
    staff: 'Specialistas',
    when: 'Laikas',
    where: 'Adresas',
    price: 'Kaina',
    client: 'Klientas',
    manage: 'Keisti arba atšaukti vizitą',
    directions: 'Kaip nuvykti',
    addToCalendar: 'Pridėti į kalendorių',
    reason: 'Priežastis',
    codeSubject: 'Rezervacijos patvirtinimo kodas',
    codeText: (code, salon) =>
      `Jūsų rezervacijos salone ${salon} patvirtinimo kodas: ${code}\n\nKodas galioja 10 minučių. Jei vizito nerezervavote, nekreipkite dėmesio į šį laišką.`,
    codeSms: (code, salon) => `${code} - vizito kodas, ${salon}. Galioja 10 min.`,
  },
  de: {
    confirmVisit: 'Termin bestätigen',
    moveVisit: 'Termin verschieben',
    cancelVisit: 'Absagen',
    reservedProducts: 'Liegt im Salon für Sie bereit',
    salonProducts: (l) => `Der Kunde möchte kaufen: ${l} – bitte zurücklegen.`,
    subjects: {
      client_confirmation: 'Termin bestätigt',
      client_rescheduled: 'Termin verschoben',
      client_cancelled: 'Termin abgesagt',
      client_reminder: 'Erinnerung an Ihren Termin',
      salon_new_booking: 'Neue Onlinebuchung',
      salon_client_cancelled: 'Kunde hat den Termin storniert',
      salon_client_rescheduled: 'Kunde hat den Termin verschoben',
      client_awaiting_approval: 'Ihre Buchung wartet auf Bestätigung durch den Salon',
      salon_approval_needed: 'Buchung zu bestätigen',
    },
    intro: {
      client_confirmation: 'Ihr Termin ist bestätigt.',
      client_rescheduled: 'Ihr Termin wurde verschoben.',
      client_cancelled: 'Ihr Termin wurde abgesagt.',
      client_reminder: 'Wir erinnern Sie an Ihren Termin.',
      salon_new_booking: 'Eine neue Onlinebuchung.',
      salon_client_cancelled: 'Ein Kunde hat seinen Termin storniert.',
      salon_client_rescheduled: 'Ein Kunde hat seinen Termin verschoben.',
      client_awaiting_approval:
        'Der Salon bestätigt Ihre Buchung noch – die Zeit ist für Sie reserviert. Wir schreiben Ihnen, sobald der Salon sie annimmt.',
      salon_approval_needed:
        'Ein Kunde hat online gebucht. Nach den Regeln „Stornoschutz“ wartet dieser Termin auf Bestätigung – nehmen Sie ihn im Kalender an oder stornieren Sie ihn.',
    },
    service: 'Leistung',
    staff: 'Fachkraft',
    when: 'Wann',
    where: 'Adresse',
    price: 'Preis',
    client: 'Kunde',
    manage: 'Termin ändern oder absagen',
    directions: 'Route',
    addToCalendar: 'Zum Kalender hinzufügen',
    reason: 'Grund',
    codeSubject: 'Ihr Bestätigungscode für die Buchung',
    codeText: (code, salon) =>
      `Ihr Bestätigungscode für die Buchung bei ${salon}: ${code}\n\nDer Code ist 10 Minuten gültig. Falls Sie nichts gebucht haben, ignorieren Sie diese E-Mail.`,
    codeSms: (code, salon) => `${code} - Ihr Code für ${salon}. 10 Min. gültig.`,
  },
  // French puts a space before a colon: a label that gets ":" after it ends with a no-break one.
  fr: {
    confirmVisit: 'Confirmer le rendez-vous\u00a0',
    moveVisit: 'Déplacer\u00a0',
    cancelVisit: 'Annuler\u00a0',
    reservedProducts: 'Vous attend au salon\u00a0',
    salonProducts: (l) => `Le client souhaite acheter\u00a0: ${l} — mettez-le de côté.`,
    subjects: {
      client_confirmation: 'Rendez-vous confirmé',
      client_rescheduled: 'Rendez-vous déplacé',
      client_cancelled: 'Rendez-vous annulé',
      client_reminder: 'Rappel de votre rendez-vous',
      salon_new_booking: 'Nouvelle réservation en ligne',
      salon_client_cancelled: 'Un client a annulé son rendez-vous',
      salon_client_rescheduled: 'Un client a déplacé son rendez-vous',
      client_awaiting_approval: 'Votre réservation attend la confirmation du salon',
      salon_approval_needed: 'Réservation à confirmer',
    },
    intro: {
      client_confirmation: 'Votre rendez-vous est confirmé.',
      client_rescheduled: 'Votre rendez-vous a été déplacé.',
      client_cancelled: 'Votre rendez-vous a été annulé.',
      client_reminder: 'Nous vous rappelons votre rendez-vous.',
      salon_new_booking: 'Une nouvelle réservation en ligne.',
      salon_client_cancelled: 'Un client a annulé son rendez-vous.',
      salon_client_rescheduled: 'Un client a déplacé son rendez-vous.',
      client_awaiting_approval:
        'Le salon va confirmer votre réservation — le créneau vous est réservé. Nous vous écrirons dès que le salon l’aura acceptée.',
      salon_approval_needed:
        'Un client a réservé en ligne. Selon les règles de protection contre les annulations, ce rendez-vous attend une confirmation — acceptez-le ou annulez-le dans le calendrier.',
    },
    service: 'Prestation\u00a0',
    staff: 'Spécialiste\u00a0',
    when: 'Date et heure\u00a0',
    where: 'Adresse\u00a0',
    price: 'Prix\u00a0',
    client: 'Client\u00a0',
    manage: 'Modifier ou annuler le rendez-vous\u00a0',
    directions: 'Itinéraire\u00a0',
    addToCalendar: 'Ajouter au calendrier\u00a0',
    reason: 'Motif\u00a0',
    codeSubject: 'Code de confirmation de la réservation',
    codeText: (code, salon) =>
      `Votre code de confirmation pour ${salon}\u00a0: ${code}\n\nLe code est valable 10 minutes. Si vous n’avez rien réservé, ignorez cet e-mail.`,
    codeSms: (code, salon) => `${code} - code pour ${salon}. Valable 10 min.`,
  },
  es: {
    confirmVisit: 'Confirmar la cita',
    moveVisit: 'Cambiar la hora',
    cancelVisit: 'Cancelar',
    reservedProducts: 'Le espera en el salón',
    salonProducts: (l) => `El cliente quiere comprar: ${l} — resérveselo.`,
    subjects: {
      client_confirmation: 'Cita confirmada',
      client_rescheduled: 'La hora de la cita ha cambiado',
      client_cancelled: 'Cita cancelada',
      client_reminder: 'Recordatorio de su cita',
      salon_new_booking: 'Nueva reserva en línea',
      salon_client_cancelled: 'Un cliente ha cancelado su cita',
      salon_client_rescheduled: 'Un cliente ha cambiado la hora de su cita',
      client_awaiting_approval: 'Su reserva espera la confirmación del salón',
      salon_approval_needed: 'Reserva por confirmar',
    },
    intro: {
      client_confirmation: 'Su cita está confirmada.',
      client_rescheduled: 'La hora de su cita ha cambiado.',
      client_cancelled: 'Su cita se ha cancelado.',
      client_reminder: 'Le recordamos su cita.',
      salon_new_booking: 'Una nueva reserva en línea.',
      salon_client_cancelled: 'Un cliente ha cancelado su cita.',
      salon_client_rescheduled: 'Un cliente ha cambiado su cita a otra hora.',
      client_awaiting_approval:
        'El salón confirmará su reserva; la hora ya está guardada para usted. Le escribiremos cuando el salón la acepte.',
      salon_approval_needed:
        'Un cliente ha reservado en línea. Según las reglas de protección ante cancelaciones, esta cita espera confirmación: acéptela o cancélela en el calendario.',
    },
    service: 'Servicio',
    staff: 'Especialista',
    when: 'Fecha y hora',
    where: 'Dirección',
    price: 'Precio',
    client: 'Cliente',
    manage: 'Cambiar o cancelar la cita',
    directions: 'Cómo llegar',
    addToCalendar: 'Añadir al calendario',
    reason: 'Motivo',
    codeSubject: 'Código de confirmación de la reserva',
    codeText: (code, salon) =>
      `Su código de confirmación para ${salon}: ${code}\n\nEl código es válido durante 10 minutos. Si no ha hecho ninguna reserva, ignore este correo.`,
    codeSms: (code, salon) => `${code} - su código para ${salon}. Válido 10 min.`,
  },
  it: {
    confirmVisit: 'Conferma l’appuntamento',
    moveVisit: 'Sposta',
    cancelVisit: 'Disdici',
    reservedProducts: 'La aspetta in salone',
    salonProducts: (l) => `Il cliente vuole acquistare: ${l} — da mettere da parte.`,
    subjects: {
      client_confirmation: 'Appuntamento confermato',
      client_rescheduled: 'Appuntamento spostato',
      client_cancelled: 'Appuntamento disdetto',
      client_reminder: 'Promemoria: il Suo appuntamento',
      salon_new_booking: 'Nuova prenotazione online',
      salon_client_cancelled: 'Un cliente ha annullato l’appuntamento',
      salon_client_rescheduled: 'Un cliente ha spostato l’appuntamento',
      client_awaiting_approval: 'La prenotazione attende la conferma del salone',
      salon_approval_needed: 'Prenotazione da confermare',
    },
    intro: {
      client_confirmation: 'Il Suo appuntamento è confermato.',
      client_rescheduled: 'Il Suo appuntamento è stato spostato.',
      client_cancelled: 'Il Suo appuntamento è stato disdetto.',
      client_reminder: 'Le ricordiamo il Suo appuntamento.',
      salon_new_booking: 'Una nuova prenotazione online.',
      salon_client_cancelled: 'Un cliente ha annullato l’appuntamento.',
      salon_client_rescheduled: 'Un cliente ha spostato l’appuntamento a un altro orario.',
      client_awaiting_approval:
        'Il salone confermerà la prenotazione: l’orario è già riservato per Lei. Le scriveremo quando il salone la accetterà.',
      salon_approval_needed:
        'Un cliente ha prenotato online. Secondo le regole di protezione contro le disdette, questo appuntamento attende conferma: lo accetti o lo annulli nel calendario.',
    },
    service: 'Servizio',
    staff: 'Specialista',
    when: 'Data e ora',
    where: 'Indirizzo',
    price: 'Prezzo',
    client: 'Cliente',
    manage: 'Modifica o disdici l’appuntamento',
    directions: 'Indicazioni stradali',
    addToCalendar: 'Aggiungi al calendario',
    reason: 'Motivo',
    codeSubject: 'Codice di conferma della prenotazione',
    codeText: (code, salon) =>
      `Il Suo codice di conferma per ${salon}: ${code}\n\nIl codice è valido per 10 minuti. Se non ha effettuato una prenotazione, ignori questa e-mail.`,
    codeSms: (code, salon) => `${code} - codice per ${salon}. Valido 10 min.`,
  },
  pt: {
    confirmVisit: 'Confirmar a marcação',
    moveVisit: 'Alterar o horário',
    cancelVisit: 'Cancelar',
    reservedProducts: 'À sua espera no salão',
    salonProducts: (l) => `O cliente quer comprar: ${l} — reserve para ele.`,
    subjects: {
      client_confirmation: 'Marcação confirmada',
      client_rescheduled: 'Horário da marcação alterado',
      client_cancelled: 'Marcação cancelada',
      client_reminder: 'Lembrete da sua marcação',
      salon_new_booking: 'Nova marcação online',
      salon_client_cancelled: 'Um cliente cancelou a marcação',
      salon_client_rescheduled: 'Um cliente alterou o horário da marcação',
      client_awaiting_approval: 'A sua marcação aguarda a confirmação do salão',
      salon_approval_needed: 'Marcação por confirmar',
    },
    intro: {
      client_confirmation: 'A sua marcação está confirmada.',
      client_rescheduled: 'O horário da sua marcação foi alterado.',
      client_cancelled: 'A sua marcação foi cancelada.',
      client_reminder: 'Lembramos a sua marcação.',
      salon_new_booking: 'Uma nova marcação online.',
      salon_client_cancelled: 'Um cliente cancelou a marcação.',
      salon_client_rescheduled: 'Um cliente mudou a marcação para outro horário.',
      client_awaiting_approval:
        'O salão vai confirmar a sua marcação — o horário já está reservado para si. Escrevemos-lhe quando o salão a aceitar.',
      salon_approval_needed:
        'Um cliente fez uma marcação online. Segundo as regras de proteção contra cancelamentos, esta marcação aguarda confirmação — aceite-a ou cancele-a no calendário.',
    },
    service: 'Serviço',
    staff: 'Especialista',
    when: 'Data e hora',
    where: 'Morada',
    price: 'Preço',
    client: 'Cliente',
    manage: 'Alterar ou cancelar a marcação',
    directions: 'Como chegar',
    addToCalendar: 'Adicionar ao calendário',
    reason: 'Motivo',
    codeSubject: 'Código de confirmação da marcação',
    codeText: (code, salon) =>
      `O seu código de confirmação para ${salon}: ${code}\n\nO código é válido durante 10 minutos. Se não fez nenhuma marcação, ignore este e-mail.`,
    codeSms: (code, salon) => `${code} - código para ${salon}. Válido 10 min.`,
  },
  lv: {
    confirmVisit: 'Apstiprināt vizīti',
    moveVisit: 'Mainīt laiku',
    cancelVisit: 'Atcelt',
    reservedProducts: 'Gaida Jūs salonā',
    salonProducts: (l) => `Klients vēlas iegādāties: ${l} – lūdzu, atlieciet.`,
    subjects: {
      client_confirmation: 'Vizīte apstiprināta',
      client_rescheduled: 'Vizītes laiks mainīts',
      client_cancelled: 'Vizīte atcelta',
      client_reminder: 'Atgādinājums par vizīti',
      salon_new_booking: 'Jauna tiešsaistes rezervācija',
      salon_client_cancelled: 'Klients atcēla vizīti',
      salon_client_rescheduled: 'Klients mainīja vizītes laiku',
      client_awaiting_approval: 'Rezervācija gaida salona apstiprinājumu',
      salon_approval_needed: 'Rezervācija jāapstiprina',
    },
    intro: {
      client_confirmation: 'Jūsu vizīte ir apstiprināta.',
      client_rescheduled: 'Jūsu vizītes laiks ir mainīts.',
      client_cancelled: 'Jūsu vizīte ir atcelta.',
      client_reminder: 'Atgādinām par Jūsu vizīti.',
      salon_new_booking: 'Jauna rezervācija internetā.',
      salon_client_cancelled: 'Klients atcēla vizīti.',
      salon_client_rescheduled: 'Klients pārcēla vizīti uz citu laiku.',
      client_awaiting_approval:
        'Salons apstiprinās Jūsu rezervāciju – laiks Jums jau ir rezervēts. Kad salons to pieņems, nosūtīsim e-pastu.',
      salon_approval_needed:
        'Klients rezervēja vizīti tiešsaistē. Saskaņā ar noteikumiem „Aizsardzība pret atcelšanu” šī vizīte gaida apstiprinājumu – pieņemiet vai atceliet to kalendārā.',
    },
    service: 'Pakalpojums',
    staff: 'Speciālists',
    when: 'Laiks',
    where: 'Adrese',
    price: 'Cena',
    client: 'Klients',
    manage: 'Mainīt vai atcelt vizīti',
    directions: 'Kā nokļūt',
    addToCalendar: 'Pievienot kalendāram',
    reason: 'Iemesls',
    codeSubject: 'Rezervācijas apstiprinājuma kods',
    codeText: (code, salon) =>
      `Jūsu rezervācijas apstiprinājuma kods salonam ${salon}: ${code}\n\nKods ir derīgs 10 minūtes. Ja Jūs neko nerezervējāt, neņemiet vērā šo ziņu.`,
    codeSms: (code, salon) => `${code} - vizītes kods, ${salon}. Derīgs 10 min.`,
  },
  et: {
    confirmVisit: 'Kinnitan visiidi',
    moveVisit: 'Muuda aega',
    cancelVisit: 'Tühista',
    reservedProducts: 'Ootab teid salongis',
    salonProducts: (l) => `Klient soovib osta: ${l} – pange see talle kõrvale.`,
    subjects: {
      client_confirmation: 'Visiit on kinnitatud',
      client_rescheduled: 'Visiidi aeg on muudetud',
      client_cancelled: 'Visiit on tühistatud',
      client_reminder: 'Visiidi meeldetuletus',
      salon_new_booking: 'Uus veebibroneering',
      salon_client_cancelled: 'Klient tühistas visiidi',
      salon_client_rescheduled: 'Klient muutis visiidi aega',
      client_awaiting_approval: 'Broneering ootab salongi kinnitust',
      salon_approval_needed: 'Broneering vajab kinnitust',
    },
    intro: {
      client_confirmation: 'Teie visiit on kinnitatud.',
      client_rescheduled: 'Teie visiidi aega on muudetud.',
      client_cancelled: 'Teie visiit on tühistatud.',
      client_reminder: 'Tuletame meelde teie visiiti.',
      salon_new_booking: 'Uus broneering veebist.',
      salon_client_cancelled: 'Klient tühistas visiidi.',
      salon_client_rescheduled: 'Klient muutis visiidi aega.',
      client_awaiting_approval:
        'Salong kinnitab teie broneeringu – aeg on teile reserveeritud. Kirjutame teile, kui salong selle vastu võtab.',
      salon_approval_needed:
        'Klient broneeris visiidi veebis. Tühistamiskaitse reeglite järgi ootab see visiit kinnitust – võtke see kalendris vastu või tühistage.',
    },
    service: 'Teenus',
    staff: 'Spetsialist',
    when: 'Aeg',
    where: 'Aadress',
    price: 'Hind',
    client: 'Klient',
    manage: 'Muuda visiiti või tühista see',
    directions: 'Kuidas kohale jõuda',
    addToCalendar: 'Lisa kalendrisse',
    reason: 'Põhjus',
    codeSubject: 'Broneeringu kinnituskood',
    codeText: (code, salon) =>
      `Teie broneeringu kinnituskood (${salon}): ${code}\n\nKood kehtib 10 minutit. Kui teie ei broneerinud, jätke see kiri tähelepanuta.`,
    codeSms: (code, salon) => `${code} - teie kood, ${salon}. Kehtib 10 min.`,
  },
  cs: {
    confirmVisit: 'Potvrzuji návštěvu',
    moveVisit: 'Změnit termín',
    cancelVisit: 'Zrušit',
    reservedProducts: 'Čeká na vás v salonu',
    salonProducts: (l) => `Klient chce koupit: ${l} — odložte to pro něj.`,
    subjects: {
      client_confirmation: 'Návštěva potvrzena',
      client_rescheduled: 'Termín návštěvy změněn',
      client_cancelled: 'Návštěva zrušena',
      client_reminder: 'Připomenutí návštěvy',
      salon_new_booking: 'Nová online rezervace',
      salon_client_cancelled: 'Klient zrušil návštěvu',
      salon_client_rescheduled: 'Klient změnil termín návštěvy',
      client_awaiting_approval: 'Rezervace čeká na potvrzení salonu',
      salon_approval_needed: 'Rezervace k potvrzení',
    },
    intro: {
      client_confirmation: 'Vaše návštěva je potvrzená.',
      client_rescheduled: 'Termín vaší návštěvy se změnil.',
      client_cancelled: 'Vaše návštěva byla zrušena.',
      client_reminder: 'Připomínáme vaši návštěvu.',
      salon_new_booking: 'Nová online rezervace.',
      salon_client_cancelled: 'Klient zrušil návštěvu.',
      salon_client_rescheduled: 'Klient přesunul návštěvu na nový termín.',
      client_awaiting_approval:
        'Salon vaši rezervaci potvrdí — termín vám držíme. Napíšeme vám, až ji salon přijme.',
      salon_approval_needed:
        'Klient si rezervoval návštěvu online. Podle pravidel „Ochrana proti rušení návštěv“ tato návštěva čeká na potvrzení — přijměte ji, nebo zrušte v kalendáři.',
    },
    service: 'Služba',
    staff: 'Specialista',
    when: 'Termín',
    where: 'Adresa',
    price: 'Cena',
    client: 'Klient',
    manage: 'Změnit nebo zrušit návštěvu',
    directions: 'Trasa do salonu',
    addToCalendar: 'Přidat do kalendáře',
    reason: 'Důvod',
    codeSubject: 'Potvrzovací kód rezervace',
    codeText: (code, salon) =>
      `Váš potvrzovací kód rezervace (${salon}): ${code}\n\nKód platí 10 minut. Pokud jste nic nerezervovali, zprávu ignorujte.`,
    codeSms: (code, salon) => `${code} - kód rezervace, ${salon}. Platí 10 min.`,
  },
  sk: {
    confirmVisit: 'Potvrdiť návštevu',
    moveVisit: 'Zmeniť termín',
    cancelVisit: 'Zrušiť',
    reservedProducts: 'Čaká na vás v salóne',
    salonProducts: (l) => `Klient chce kúpiť: ${l} – odložte mu to.`,
    subjects: {
      client_confirmation: 'Návšteva potvrdená',
      client_rescheduled: 'Termín návštevy zmenený',
      client_cancelled: 'Návšteva zrušená',
      client_reminder: 'Pripomienka návštevy',
      salon_new_booking: 'Nová online rezervácia',
      salon_client_cancelled: 'Klient zrušil návštevu',
      salon_client_rescheduled: 'Klient zmenil termín návštevy',
      client_awaiting_approval: 'Rezervácia čaká na potvrdenie salónu',
      salon_approval_needed: 'Rezervácia na potvrdenie',
    },
    intro: {
      client_confirmation: 'Vaša návšteva je potvrdená.',
      client_rescheduled: 'Termín vašej návštevy sa zmenil.',
      client_cancelled: 'Vaša návšteva bola zrušená.',
      client_reminder: 'Pripomíname vám vašu návštevu.',
      salon_new_booking: 'Nová rezervácia cez internet.',
      salon_client_cancelled: 'Klient zrušil návštevu.',
      salon_client_rescheduled: 'Klient presunul návštevu na nový termín.',
      client_awaiting_approval:
        'Salón vašu rezerváciu ešte potvrdí – termín je pre vás rezervovaný. Keď ju salón prijme, napíšeme vám.',
      salon_approval_needed:
        'Klient si rezervoval termín online. Podľa pravidiel „Ochrana pred zrušením“ táto návšteva čaká na potvrdenie – prijmite ju alebo zrušte v kalendári.',
    },
    service: 'Služba',
    staff: 'Špecialista',
    when: 'Termín',
    where: 'Adresa',
    price: 'Cena',
    client: 'Klient',
    manage: 'Zmeniť alebo zrušiť návštevu',
    directions: 'Ako sa tam dostať',
    addToCalendar: 'Pridať do kalendára',
    reason: 'Dôvod',
    codeSubject: 'Kód na potvrdenie rezervácie',
    codeText: (code, salon) =>
      `Váš kód na potvrdenie rezervácie v salóne ${salon}: ${code}\n\nKód platí 10 minút. Ak ste si nič nerezervovali, túto správu ignorujte.`,
    codeSms: (code, salon) => `${code} - kód rezervácie, ${salon}. Platí 10 min.`,
  },
  nl: {
    confirmVisit: 'Afspraak bevestigen',
    moveVisit: 'Verzetten',
    cancelVisit: 'Annuleren',
    reservedProducts: 'Ligt voor je klaar in de salon',
    salonProducts: (l) => `De klant wil kopen: ${l}. Leg het apart.`,
    subjects: {
      client_confirmation: 'Afspraak bevestigd',
      client_rescheduled: 'Afspraak verzet',
      client_cancelled: 'Afspraak geannuleerd',
      client_reminder: 'Herinnering aan je afspraak',
      salon_new_booking: 'Nieuwe onlineboeking',
      salon_client_cancelled: 'Klant heeft een afspraak geannuleerd',
      salon_client_rescheduled: 'Klant heeft een afspraak verzet',
      client_awaiting_approval: 'Je boeking wacht op bevestiging van de salon',
      salon_approval_needed: 'Boeking om te bevestigen',
    },
    intro: {
      client_confirmation: 'Je afspraak is bevestigd.',
      client_rescheduled: 'Je afspraak is verzet.',
      client_cancelled: 'Je afspraak is geannuleerd.',
      client_reminder: 'We herinneren je aan je afspraak.',
      salon_new_booking: 'Een nieuwe onlineboeking.',
      salon_client_cancelled: 'Een klant heeft de afspraak geannuleerd.',
      salon_client_rescheduled: 'Een klant heeft de afspraak verzet.',
      client_awaiting_approval:
        'De salon bevestigt je boeking nog. De tijd is voor je gereserveerd. Je krijgt bericht zodra de salon akkoord is.',
      salon_approval_needed:
        'Een klant heeft online geboekt. Volgens de regels van de annuleringsbescherming wacht deze afspraak op bevestiging. Accepteer of annuleer hem in de agenda.',
    },
    service: 'Behandeling',
    staff: 'Specialist',
    when: 'Wanneer',
    where: 'Adres',
    price: 'Prijs',
    client: 'Klant',
    manage: 'Afspraak wijzigen of annuleren',
    directions: 'Route',
    addToCalendar: 'Toevoegen aan agenda',
    reason: 'Reden',
    codeSubject: 'Bevestigingscode voor je boeking',
    codeText: (code, salon) =>
      `Je bevestigingscode voor de boeking bij ${salon}: ${code}\n\nDe code is 10 minuten geldig. Heb je niets geboekt? Dan kun je deze e-mail negeren.`,
    codeSms: (code, salon) => `${code} - je code voor ${salon}. 10 min. geldig.`,
  },
  ro: {
    confirmVisit: 'Confirm programarea',
    moveVisit: 'Schimbă ora',
    cancelVisit: 'Anulează',
    reservedProducts: 'Vă așteaptă la salon',
    salonProducts: (l) => `Clientul vrea să cumpere: ${l} — puneți deoparte.`,
    subjects: {
      client_confirmation: 'Programare confirmată',
      client_rescheduled: 'Ora programării s-a schimbat',
      client_cancelled: 'Programare anulată',
      client_reminder: 'Memento: programarea dvs.',
      salon_new_booking: 'Programare online nouă',
      salon_client_cancelled: 'Clientul a anulat programarea',
      salon_client_rescheduled: 'Clientul a mutat programarea',
      client_awaiting_approval: 'Programarea așteaptă confirmarea salonului',
      salon_approval_needed: 'Programare de confirmat',
    },
    intro: {
      client_confirmation: 'Programarea dvs. este confirmată.',
      client_rescheduled: 'Ora programării dvs. s-a schimbat.',
      client_cancelled: 'Programarea dvs. a fost anulată.',
      client_reminder: 'Vă reamintim de programarea dvs.',
      salon_new_booking: 'O programare online nouă.',
      salon_client_cancelled: 'Clientul a anulat programarea.',
      salon_client_rescheduled: 'Clientul a mutat programarea la o oră nouă.',
      client_awaiting_approval:
        'Salonul vă va confirma programarea — ora este păstrată pentru dvs. Vă scriem când salonul o acceptă.',
      salon_approval_needed:
        'Un client s-a programat online. Conform regulilor „Protecție la anulări”, această programare așteaptă confirmarea — acceptați-o sau anulați-o în calendar.',
    },
    service: 'Serviciu',
    staff: 'Specialist',
    when: 'Când',
    where: 'Adresă',
    price: 'Preț',
    client: 'Client',
    manage: 'Modifică sau anulează programarea',
    directions: 'Cum ajung',
    addToCalendar: 'Adaugă în calendar',
    reason: 'Motiv',
    codeSubject: 'Codul de confirmare a programării',
    codeText: (code, salon) =>
      `Codul dvs. de confirmare pentru programarea la ${salon}: ${code}\n\nCodul este valabil 10 minute. Dacă nu ați făcut o programare, ignorați acest mesaj.`,
    codeSms: (code, salon) => `${code} - codul dvs. la ${salon}. Valabil 10 min.`,
  },
  bg: {
    confirmVisit: 'Потвърждавам посещението',
    moveVisit: 'Промяна на часа',
    cancelVisit: 'Отмяна',
    reservedProducts: 'Чака Ви в салона',
    salonProducts: (l) => `Клиентът иска да купи: ${l} — отделете за него.`,
    subjects: {
      client_confirmation: 'Посещението е потвърдено',
      client_rescheduled: 'Часът на посещението е променен',
      client_cancelled: 'Посещението е отменено',
      client_reminder: 'Напомняне за посещение',
      salon_new_booking: 'Нова онлайн резервация',
      salon_client_cancelled: 'Клиент отмени посещение',
      salon_client_rescheduled: 'Клиент промени часа на посещение',
      client_awaiting_approval: 'Резервацията чака потвърждение от салона',
      salon_approval_needed: 'Резервация за потвърждаване',
    },
    intro: {
      client_confirmation: 'Посещението Ви е потвърдено.',
      client_rescheduled: 'Часът на посещението Ви е променен.',
      client_cancelled: 'Посещението Ви е отменено.',
      client_reminder: 'Напомняме Ви за предстоящото посещение.',
      salon_new_booking: 'Нова онлайн резервация.',
      salon_client_cancelled: 'Клиент отмени посещението си.',
      salon_client_rescheduled: 'Клиент премести посещението си за нов час.',
      client_awaiting_approval:
        'Салонът ще потвърди резервацията Ви — часът е запазен за Вас. Ще Ви пишем, когато салонът я приеме.',
      salon_approval_needed:
        'Клиент запази час онлайн. Според правилата на „Защита от отмяна“ това посещение чака потвърждение — приемете го или го отменете в календара.',
    },
    service: 'Услуга',
    staff: 'Специалист',
    when: 'Кога',
    where: 'Адрес',
    price: 'Цена',
    client: 'Клиент',
    manage: 'Промяна или отмяна на посещението',
    directions: 'Как да стигнете',
    addToCalendar: 'Добавяне в календара',
    reason: 'Причина',
    codeSubject: 'Код за потвърждение на резервацията',
    codeText: (code, salon) =>
      `Вашият код за потвърждение на резервацията в ${salon}: ${code}\n\nКодът е валиден 10 минути. Ако не сте запазвали час, не обръщайте внимание на това съобщение.`,
    codeSms: (code, salon) => `${code} - код за час в ${salon}. Валиден 10 мин.`,
  },
  hr: {
    confirmVisit: 'Potvrđujem termin',
    moveVisit: 'Promijeni termin',
    cancelVisit: 'Otkaži',
    reservedProducts: 'Čeka vas u salonu',
    salonProducts: (l) => `Klijent želi kupiti: ${l} — odvojite za njega.`,
    subjects: {
      client_confirmation: 'Termin je potvrđen',
      client_rescheduled: 'Termin je promijenjen',
      client_cancelled: 'Termin je otkazan',
      client_reminder: 'Podsjetnik na termin',
      salon_new_booking: 'Nova online rezervacija',
      salon_client_cancelled: 'Klijent je otkazao termin',
      salon_client_rescheduled: 'Klijent je promijenio termin',
      client_awaiting_approval: 'Rezervacija čeka potvrdu salona',
      salon_approval_needed: 'Rezervacija za potvrdu',
    },
    intro: {
      client_confirmation: 'Vaš je termin potvrđen.',
      client_rescheduled: 'Vaš je termin promijenjen.',
      client_cancelled: 'Vaš je termin otkazan.',
      client_reminder: 'Podsjećamo vas na vaš termin.',
      salon_new_booking: 'Nova rezervacija putem interneta.',
      salon_client_cancelled: 'Klijent je otkazao termin.',
      salon_client_rescheduled: 'Klijent je premjestio termin na novo vrijeme.',
      client_awaiting_approval:
        'Salon će potvrditi vašu rezervaciju — vrijeme je rezervirano za vas. Javit ćemo vam kad je salon prihvati.',
      salon_approval_needed:
        'Klijent je rezervirao termin online. Prema pravilima „Zaštita od otkazivanja” ovaj termin čeka potvrdu — prihvatite ga ili otkažite u kalendaru.',
    },
    service: 'Usluga',
    staff: 'Djelatnik',
    when: 'Termin',
    where: 'Adresa',
    price: 'Cijena',
    client: 'Klijent',
    manage: 'Promijeni ili otkaži termin',
    directions: 'Kako doći',
    addToCalendar: 'Dodaj u kalendar',
    reason: 'Razlog',
    codeSubject: 'Kod za potvrdu rezervacije',
    codeText: (code, salon) =>
      `Vaš kod za potvrdu rezervacije (${salon}): ${code}\n\nKod vrijedi 10 minuta. Ako niste vi rezervirali, zanemarite ovu poruku.`,
    codeSms: (code, salon) => `${code} - kod termina, ${salon}. Vrijedi 10 min.`,
  },
  sl: {
    confirmVisit: 'Potrjujem termin',
    moveVisit: 'Prestavi termin',
    cancelVisit: 'Odpovej',
    reservedProducts: 'V salonu vas čaka',
    salonProducts: (l) => `Stranka želi kupiti: ${l} — odložite zanjo.`,
    subjects: {
      client_confirmation: 'Termin je potrjen',
      client_rescheduled: 'Termin je prestavljen',
      client_cancelled: 'Termin je odpovedan',
      client_reminder: 'Opomnik: vaš termin',
      salon_new_booking: 'Nova spletna rezervacija',
      salon_client_cancelled: 'Stranka je odpovedala termin',
      salon_client_rescheduled: 'Stranka je prestavila termin',
      client_awaiting_approval: 'Rezervacija čaka na potrditev salona',
      salon_approval_needed: 'Rezervacija za potrditev',
    },
    intro: {
      client_confirmation: 'Vaš termin je potrjen.',
      client_rescheduled: 'Vaš termin je prestavljen.',
      client_cancelled: 'Vaš termin je odpovedan.',
      client_reminder: 'Opominjamo vas na vaš termin.',
      salon_new_booking: 'Nova spletna rezervacija.',
      salon_client_cancelled: 'Stranka je odpovedala termin.',
      salon_client_rescheduled: 'Stranka je prestavila termin.',
      client_awaiting_approval:
        'Salon mora potrditi vašo rezervacijo — ura je rezervirana za vas. Ko jo salon sprejme, vam pišemo.',
      salon_approval_needed:
        'Stranka je rezervirala prek spleta. Po pravilih »Zaščita pred odpovedmi« ta termin čaka na potrditev — v koledarju ga sprejmite ali odpovejte.',
    },
    service: 'Storitev',
    staff: 'Izvajalec',
    when: 'Kdaj',
    where: 'Naslov',
    price: 'Cena',
    client: 'Stranka',
    manage: 'Spremeni ali odpovej termin',
    directions: 'Pot do salona',
    addToCalendar: 'Dodaj v koledar',
    reason: 'Razlog',
    codeSubject: 'Koda za potrditev rezervacije',
    codeText: (code, salon) =>
      `Koda za potrditev rezervacije: ${code}\nSalon: ${salon}\n\nKoda velja 10 minut. Če niste rezervirali vi, prezrite to sporočilo.`,
    codeSms: (code, salon) => `${code} - koda termina, ${salon}. Velja 10 min.`,
  },
  da: {
    confirmVisit: 'Bekræft min tid',
    moveVisit: 'Flyt tid',
    cancelVisit: 'Afbestil',
    reservedProducts: 'Ligger klar til dig i salonen',
    salonProducts: (l) => `Kunden vil købe: ${l} – læg det til side.`,
    subjects: {
      client_confirmation: 'Din tid er bekræftet',
      client_rescheduled: 'Din tid er flyttet',
      client_cancelled: 'Din tid er afbestilt',
      client_reminder: 'Påmindelse om din tid',
      salon_new_booking: 'Ny onlinebooking',
      salon_client_cancelled: 'En kunde har afbestilt sin tid',
      salon_client_rescheduled: 'En kunde har flyttet sin tid',
      client_awaiting_approval: 'Din booking venter på salonens bekræftelse',
      salon_approval_needed: 'Booking, der skal bekræftes',
    },
    intro: {
      client_confirmation: 'Din tid er bekræftet.',
      client_rescheduled: 'Din tid er blevet flyttet.',
      client_cancelled: 'Din tid er blevet afbestilt.',
      client_reminder: 'Vi minder dig om din tid.',
      salon_new_booking: 'Der er kommet en ny onlinebooking.',
      salon_client_cancelled: 'En kunde har afbestilt sin tid.',
      salon_client_rescheduled: 'En kunde har flyttet sin tid.',
      client_awaiting_approval:
        'Salonen skal bekræfte din booking – tiden er reserveret til dig. Vi skriver, når salonen har accepteret den.',
      salon_approval_needed:
        'En kunde har booket online. Efter reglerne i »Beskyttelse mod afbud« venter tiden på bekræftelse – accepter eller afbestil den i kalenderen.',
    },
    service: 'Behandling',
    staff: 'Behandler',
    when: 'Hvornår',
    where: 'Adresse',
    price: 'Pris',
    client: 'Kunde',
    manage: 'Flyt eller afbestil din tid',
    directions: 'Find vej',
    addToCalendar: 'Føj til kalender',
    reason: 'Årsag',
    codeSubject: 'Din bekræftelseskode til bookingen',
    codeText: (code, salon) =>
      `Din bekræftelseskode til ${salon}: ${code}\n\nKoden gælder i 10 minutter. Hvis du ikke har booket en tid, kan du se bort fra denne mail.`,
    codeSms: (code, salon) => `${code} - din kode til ${salon}. Gælder i 10 min.`,
  },
  sv: {
    confirmVisit: 'Bekräfta bokningen',
    moveVisit: 'Ändra tid',
    cancelVisit: 'Avboka',
    reservedProducts: 'Väntar på dig i salongen',
    salonProducts: (l) => `Kunden vill köpa: ${l} – lägg undan det åt kunden.`,
    subjects: {
      client_confirmation: 'Din bokning är bekräftad',
      client_rescheduled: 'Din bokade tid har ändrats',
      client_cancelled: 'Din bokning är avbokad',
      client_reminder: 'Påminnelse om din bokning',
      salon_new_booking: 'Ny onlinebokning',
      salon_client_cancelled: 'En kund har avbokat',
      salon_client_rescheduled: 'En kund har ändrat sin tid',
      client_awaiting_approval: 'Din bokning väntar på salongens bekräftelse',
      salon_approval_needed: 'Bokning att bekräfta',
    },
    intro: {
      client_confirmation: 'Din bokning är bekräftad.',
      client_rescheduled: 'Tiden för din bokning har ändrats.',
      client_cancelled: 'Din bokning har avbokats.',
      client_reminder: 'Vi vill påminna dig om din bokning.',
      salon_new_booking: 'Ny bokning via nätet.',
      salon_client_cancelled: 'En kund har avbokat sin tid.',
      salon_client_rescheduled: 'En kund har flyttat sin bokning till en ny tid.',
      client_awaiting_approval:
        'Salongen ska bekräfta din bokning – tiden är reserverad för dig. Vi hör av oss när salongen har godkänt den.',
      salon_approval_needed:
        'En kund har bokat online. Enligt reglerna i ”Avbokningsskydd” väntar bokningen på bekräftelse – godkänn eller avboka den i kalendern.',
    },
    service: 'Tjänst',
    staff: 'Specialist',
    when: 'Tid',
    where: 'Adress',
    price: 'Pris',
    client: 'Kund',
    manage: 'Ändra eller avboka',
    directions: 'Hitta hit',
    addToCalendar: 'Lägg till i kalendern',
    reason: 'Orsak',
    codeSubject: 'Bekräftelsekod för din bokning',
    codeText: (code, salon) =>
      `Din bekräftelsekod för bokningen hos ${salon}: ${code}\n\nKoden gäller i 10 minuter. Om det inte var du som bokade kan du bortse från det här mejlet.`,
    codeSms: (code, salon) => `${code} - din kod hos ${salon}. Gäller i 10 min.`,
  },
  fi: {
    confirmVisit: 'Vahvistan varauksen',
    moveVisit: 'Siirrä aikaa',
    cancelVisit: 'Peru',
    reservedProducts: 'Odottaa sinua salongissa',
    salonProducts: (l) => `Asiakas haluaa ostaa: ${l} – varaa hänelle.`,
    subjects: {
      client_confirmation: 'Varaus vahvistettu',
      client_rescheduled: 'Varauksen aika muuttui',
      client_cancelled: 'Varaus peruttu',
      client_reminder: 'Muistutus varauksestasi',
      salon_new_booking: 'Uusi nettivaraus',
      salon_client_cancelled: 'Asiakas perui varauksen',
      salon_client_rescheduled: 'Asiakas siirsi varausta',
      client_awaiting_approval: 'Varaus odottaa salongin vahvistusta',
      salon_approval_needed: 'Vahvistettava varaus',
    },
    intro: {
      client_confirmation: 'Varauksesi on vahvistettu.',
      client_rescheduled: 'Varauksesi aika on muuttunut.',
      client_cancelled: 'Varauksesi on peruttu.',
      client_reminder: 'Muistutamme varauksestasi.',
      salon_new_booking: 'Uusi varaus netistä.',
      salon_client_cancelled: 'Asiakas perui varauksensa.',
      salon_client_rescheduled: 'Asiakas siirsi varauksensa uuteen aikaan.',
      client_awaiting_approval:
        'Salonki vahvistaa varauksesi – aika on varattu sinulle. Kirjoitamme, kun salonki hyväksyy sen.',
      salon_approval_needed:
        'Asiakas varasi ajan netissä. Peruutussuojan sääntöjen mukaan tämä varaus odottaa vahvistusta – hyväksy tai peru se kalenterissa.',
    },
    service: 'Palvelu',
    staff: 'Tekijä',
    when: 'Aika',
    where: 'Osoite',
    price: 'Hinta',
    client: 'Asiakas',
    manage: 'Muuta varausta tai peru se',
    directions: 'Reittiohjeet',
    addToCalendar: 'Lisää kalenteriin',
    reason: 'Syy',
    codeSubject: 'Varauksen vahvistuskoodi',
    codeText: (code, salon) =>
      `Varauksesi vahvistuskoodi, salonki ${salon}: ${code}\n\nKoodi on voimassa 10 minuuttia. Jos et tehnyt varausta, jätä viesti huomiotta.`,
    codeSms: (code, salon) => `${code} - varauskoodi, ${salon}. Voimassa 10 min.`,
  },
  el: {
    confirmVisit: 'Επιβεβαίωση ραντεβού',
    moveVisit: 'Αλλαγή ώρας',
    cancelVisit: 'Ακύρωση',
    reservedProducts: 'Σας περιμένουν στο σαλόνι',
    salonProducts: (l) => `Ο πελάτης θέλει να αγοράσει: ${l} — κρατήστε τα για αυτόν.`,
    subjects: {
      client_confirmation: 'Το ραντεβού επιβεβαιώθηκε',
      client_rescheduled: 'Η ώρα του ραντεβού άλλαξε',
      client_cancelled: 'Το ραντεβού ακυρώθηκε',
      client_reminder: 'Υπενθύμιση ραντεβού',
      salon_new_booking: 'Νέα online κράτηση',
      salon_client_cancelled: 'Ένας πελάτης ακύρωσε το ραντεβού',
      salon_client_rescheduled: 'Ένας πελάτης άλλαξε την ώρα του ραντεβού',
      client_awaiting_approval: 'Η κράτησή σας αναμένει επιβεβαίωση από το σαλόνι',
      salon_approval_needed: 'Κράτηση προς επιβεβαίωση',
    },
    intro: {
      client_confirmation: 'Το ραντεβού σας επιβεβαιώθηκε.',
      client_rescheduled: 'Η ώρα του ραντεβού σας άλλαξε.',
      client_cancelled: 'Το ραντεβού σας ακυρώθηκε.',
      client_reminder: 'Σας υπενθυμίζουμε το ραντεβού σας.',
      salon_new_booking: 'Μια νέα κράτηση μέσω διαδικτύου.',
      salon_client_cancelled: 'Ένας πελάτης ακύρωσε το ραντεβού του.',
      salon_client_rescheduled: 'Ένας πελάτης μετέφερε το ραντεβού του σε νέα ώρα.',
      client_awaiting_approval:
        'Το σαλόνι θα επιβεβαιώσει την κράτησή σας — η ώρα είναι κρατημένη για εσάς. Θα σας γράψουμε μόλις το σαλόνι τη δεχτεί.',
      salon_approval_needed:
        'Ένας πελάτης έκλεισε ραντεβού online. Σύμφωνα με τους κανόνες «Προστασία από ακυρώσεις», το ραντεβού αναμένει επιβεβαίωση — δεχτείτε το ή ακυρώστε το στο ημερολόγιο.',
    },
    service: 'Υπηρεσία',
    staff: 'Ειδικός',
    when: 'Πότε',
    where: 'Διεύθυνση',
    price: 'Τιμή',
    client: 'Πελάτης',
    manage: 'Αλλαγή ή ακύρωση ραντεβού',
    directions: 'Οδηγίες διαδρομής',
    addToCalendar: 'Προσθήκη στο ημερολόγιο',
    reason: 'Λόγος',
    codeSubject: 'Κωδικός επιβεβαίωσης κράτησης',
    codeText: (code, salon) =>
      `Ο κωδικός επιβεβαίωσης της κράτησής σας (${salon}): ${code}\n\nΟ κωδικός ισχύει για 10 λεπτά. Αν δεν κάνατε εσείς την κράτηση, αγνοήστε αυτό το μήνυμα.`,
    codeSms: (code, salon) => `${code} - κωδικός για ${salon}. Ισχύει 10 λεπτά.`,
  },
  hu: {
    confirmVisit: 'Időpont megerősítése',
    moveVisit: 'Időpont módosítása',
    cancelVisit: 'Lemondás',
    reservedProducts: 'A szalonban várja Önt',
    salonProducts: (l) => `A vendég szeretné megvenni: ${l} – tegye félre neki.`,
    subjects: {
      client_confirmation: 'Időpont megerősítve',
      client_rescheduled: 'Az időpont módosult',
      client_cancelled: 'Időpont lemondva',
      client_reminder: 'Emlékeztető az időpontjáról',
      salon_new_booking: 'Új online foglalás',
      salon_client_cancelled: 'A vendég lemondta az időpontot',
      salon_client_rescheduled: 'A vendég módosította az időpontot',
      client_awaiting_approval: 'A foglalás a szalon visszaigazolására vár',
      salon_approval_needed: 'Visszaigazolandó foglalás',
    },
    intro: {
      client_confirmation: 'Az időpontja meg van erősítve.',
      client_rescheduled: 'Az időpontja módosult.',
      client_cancelled: 'Az időpontját lemondták.',
      client_reminder: 'Emlékeztetjük az időpontjára.',
      salon_new_booking: 'Új online foglalás érkezett.',
      salon_client_cancelled: 'A vendég lemondta az időpontját.',
      salon_client_rescheduled: 'A vendég új időpontra helyezte át a foglalását.',
      client_awaiting_approval:
        'A szalon visszaigazolja a foglalását – az időpontot fenntartjuk Önnek. Írunk, amint a szalon elfogadja.',
      salon_approval_needed:
        'A vendég online foglalt. A „Lemondás elleni védelem” szabályai szerint ez az időpont visszaigazolásra vár – fogadja el vagy mondja le a naptárban.',
    },
    service: 'Szolgáltatás',
    staff: 'Szakember',
    when: 'Időpont',
    where: 'Cím',
    price: 'Ár',
    client: 'Vendég',
    manage: 'Időpont módosítása vagy lemondása',
    directions: 'Útvonalterv',
    addToCalendar: 'Hozzáadás a naptárhoz',
    reason: 'Ok',
    codeSubject: 'A foglalás megerősítő kódja',
    codeText: (code, salon) =>
      `Foglalásának megerősítő kódja (${salon}): ${code}\n\nA kód 10 percig érvényes. Ha nem Ön foglalt, hagyja figyelmen kívül ezt az üzenetet.`,
    codeSms: (code, salon) => `${code} - kódja, ${salon}. 10 percig érvényes.`,
  },
};

/** What an American reads differently (owner 01.01.2027); everything else as in WORDS. */
const AMERICAN: AmericanWords<Words> = {
  en: {
    salonProducts: (l) => `The client wants to buy: ${l} — set it aside for them.`,
    subjects: {
      client_cancelled: 'Appointment canceled',
      salon_client_cancelled: 'Client canceled an appointment',
    },
    intro: {
      client_cancelled: 'Your appointment has been canceled.',
      salon_client_cancelled: 'A client canceled their appointment.',
    },
  },
  es: { addToCalendar: 'Agregar al calendario' },
};

const wordsFor = (locale: Locale, timeZone?: string): Words =>
  salonWords(WORDS, locale, timeZone, AMERICAN);

export const LOCALE_TAGS: Record<Locale, string> = {
  pl: 'pl-PL',
  uk: 'uk-UA',
  ru: 'ru-RU',
  en: 'en-GB',
  tr: 'tr-TR',
  sq: 'sq-AL',
  lt: 'lt-LT',
  de: 'de-DE',
  fr: 'fr-FR',
  es: 'es-ES',
  it: 'it-IT',
  pt: 'pt-PT',
  lv: 'lv-LV',
  et: 'et-EE',
  cs: 'cs-CZ',
  sk: 'sk-SK',
  nl: 'nl-NL',
  ro: 'ro-RO',
  bg: 'bg-BG',
  hr: 'hr-HR',
  sl: 'sl-SI',
  da: 'da-DK',
  sv: 'sv-SE',
  fi: 'fi-FI',
  el: 'el-GR',
  hu: 'hu-HU',
};

export function formatWhen(date: Date, timeZone: string, locale: Locale): string {
  const tag = salonTag(LOCALE_TAGS[locale], timeZone);
  return plainSpaces(
    new Intl.DateTimeFormat(tag, {
      timeZone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      ...clockParts(tag),
    }).format(date),
  );
}

/** An amount in hundredths of the salon's currency, in the reader's language. */
export function formatPrice(hundredths: number, currency: string, locale: Locale): string {
  return formatMoney(hundredths, currency, LOCALE_TAGS[locale]);
}

/** Beside the price in a letter of a salon in the USA that adds sales tax on top of it. */
const PLUS_TAX: Record<Locale, string> = {
  pl: 'plus podatek',
  uk: 'плюс податок',
  ru: 'плюс налог',
  en: 'plus tax',
  tr: 'vergi hariç',
  sq: 'plus taksa',
  lt: 'plius mokestis',
  de: 'zzgl. Steuer',
  fr: 'hors taxe',
  es: 'más impuestos',
  it: 'più imposta',
  pt: 'mais imposto',
  lv: 'plus nodoklis',
  et: 'lisandub maks',
  cs: 'plus daň',
  sk: 'plus daň',
  nl: 'plus belasting',
  ro: 'plus taxă',
  bg: 'плюс данък',
  hr: 'plus porez',
  sl: 'plus davek',
  da: 'plus skat',
  sv: 'plus skatt',
  fi: 'lisäksi vero',
  el: 'συν φόρο',
  hu: 'plusz adó',
};

export const withPlusTax = (price: string, taxed: boolean, locale: Locale) =>
  taxed ? `${price} ${PLUS_TAX[locale]}` : price;

/**
 * Task 361: Google Maps directions to the salon (the maps app on a phone, the site on a computer),
 * free and without a key; the salon's name goes with the address. The same link as "Jak dojechać"
 * on the booking pages and in the client app.
 */
export function directionsLink(salonName: string, address: string): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${salonName}, ${address}`)}`;
}

export function renderAppointmentEmail(
  kind: Kind,
  locale: Locale,
  d: AppointmentDetails,
): { subject: string; text: string; actions: { label: string; url: string }[] } {
  const w = wordsFor(locale, d.timeZone);
  const actions: { label: string; url: string }[] = [];
  const forSalon = kind.startsWith('salon_');
  const lines = [
    w.intro[kind],
    '',
    `${w.service}: ${d.serviceName}`,
    `${w.staff}: ${d.staffName}`,
    `${w.when}: ${d.when}`,
    `${w.price}: ${d.price}`,
    forSalon
      ? `${w.client}: ${[d.customerName, d.customerPhone].filter(Boolean).join(', ')}`
      : `${w.where}: ${d.salonName}, ${d.address}`,
  ];
  if (d.reason) lines.push(`${w.reason}: ${d.reason}`);
  if (kind === 'client_reminder' && d.products?.length) {
    lines.push('', `${w.reservedProducts}: ${d.products.join(', ')}`);
  }
  if ((kind === 'salon_new_booking' || kind === 'salon_approval_needed') && d.products?.length) {
    lines.push('', w.salonProducts(d.products.join(', ')));
  }
  if (d.manageLink && d.reminderStart) {
    actions.push(
      {
        label: w.confirmVisit,
        url: `${d.manageLink}?action=confirm&start=${encodeURIComponent(d.reminderStart)}`,
      },
      { label: w.moveVisit, url: `${d.manageLink}?action=move` },
      { label: w.cancelVisit, url: `${d.manageLink}?action=cancel` },
    );
    for (const action of actions) lines.push('', `${action.label}:`, action.url);
  } else if (d.manageLink) lines.push('', `${w.manage}:`, d.manageLink);
  lines.push(...visitLinks(locale, d, !forSalon && kind !== 'client_cancelled'));
  return { subject: `${w.subjects[kind]} — ${d.salonName}`, text: lines.join('\n'), actions };
}

export function visitLinks(
  locale: Locale,
  d: Pick<AppointmentDetails, 'calendarLink' | 'salonName' | 'address' | 'timeZone'>,
  includeDirections: boolean,
): string[] {
  const w = wordsFor(locale, d.timeZone);
  const lines: string[] = [];
  if (d.calendarLink) lines.push('', `${w.addToCalendar}:`, d.calendarLink);
  // Task 361: the way to the salon — in the client's emails about a visit that is still on.
  if (includeDirections) {
    lines.push('', `${w.directions}:`, directionsLink(d.salonName, d.address));
  }
  return lines;
}

/** Task 20: title and notes of the visit in the client's calendar, in the client's language. */
export function renderCalendarEvent(
  locale: Locale,
  d: Pick<AppointmentDetails, 'salonName' | 'serviceName' | 'staffName' | 'manageLink'>,
): { summary: string; description: string } {
  const w = WORDS[locale];
  const lines = [`${w.service}: ${d.serviceName}`, `${w.staff}: ${d.staffName}`];
  if (d.manageLink) lines.push('', `${w.manage}:`, d.manageLink);
  return { summary: `${d.serviceName} — ${d.salonName}`, description: lines.join('\n') };
}

export function renderCodeEmail(
  locale: Locale,
  code: string,
  salonName: string,
): { subject: string; text: string } {
  const w = WORDS[locale];
  return { subject: w.codeSubject, text: w.codeText(code, salonName) };
}

/** The booking code by SMS (no subject, kept short). */
export function renderCodeSms(locale: Locale, code: string, salonName: string): string {
  return WORDS[locale].codeSms(code, salonName.slice(0, 30));
}

export type NotificationKind = Kind;

/** The subject of a client email without the salon's name — also the title of its push message. */
export function clientSubject(kind: NotificationKind, locale: Locale, timeZone?: string): string {
  return (wordsFor(locale, timeZone) ?? WORDS.pl).subjects[kind];
}

/** Task 10f: "your points expire soon" — sent once for each date, a week before. */
const BONUS_EXPIRING: Record<
  Locale,
  [string, (amount: string, date: string, salon: string) => string]
> = {
  pl: [
    'Twoje bonusy wkrótce wygasną',
    (a, d, s) => `W ${s} masz ${a} bonusów, które wygasną ${d}.`,
  ],
  en: [
    'Your bonuses expire soon',
    (a, d, s) => `At ${s}, ${a} of your bonus balance expires on ${d}.`,
  ],
  uk: [
    'Термін дії ваших бонусів скоро спливає',
    (a, d, s) => `У ${s} термін дії бонусів на ${a} спливає ${d}.`,
  ],
  ru: [
    'Ваши бонусы скоро сгорят',
    (a, d, s) => `В ${s} срок действия бонусов на ${a} истекает ${d}.`,
  ],
  sq: [
    'Bonuset tuaja skadojnë së shpejti',
    (a, d, s) => `Te ${s}, bonuset në vlerën ${a} skadojnë më ${d}.`,
  ],
  tr: [
    'Bonuslarınızın süresi yakında doluyor',
    (a, d, s) => `${s} salonundaki ${a} bonusunuzun süresi ${d} tarihinde doluyor.`,
  ],
  lt: [
    'Netrukus baigsis Jūsų bonusų galiojimas',
    // The date goes first: it ends with "d." and would double the full stop.
    (a, d, s) => `${d} baigsis ${a} bonusų galiojimas salone ${s}.`,
  ],
  de: [
    'Ihr Bonusguthaben läuft bald ab',
    (a, d, s) => `Bei ${s} läuft Ihr Bonusguthaben von ${a} am ${d} ab.`,
  ],
  fr: ['Vos bonus expirent bientôt', (a, d, s) => `Chez ${s}, ${a} de bonus expirent le ${d}.`],
  es: ['Sus bonus caducan pronto', (a, d, s) => `En ${s}, ${a} de sus bonus caducan el ${d}.`],
  it: ['I Suoi bonus scadono presto', (a, d, s) => `Presso ${s}, ${a} di bonus scadono il ${d}.`],
  pt: ['Os seus bónus expiram em breve', (a, d, s) => `Em ${s}, ${a} de bónus expiram a ${d}.`],
  lv: [
    'Jūsu bonusiem drīz beigsies termiņš',
    (a, d, s) => `Salonā ${s} Jums ir bonusi: ${a}. Tie ir derīgi līdz: ${d}.`,
  ],
  et: ['Teie boonused aeguvad peagi', (a, d, s) => `Salong ${s}: teie boonused ${a} aeguvad ${d}.`],
  cs: ['Vaše bonusy brzy vyprší', (a, d, s) => `${s}: část vašich bonusů (${a}) vyprší ${d}.`],
  sk: [
    'Platnosť vašich bonusov čoskoro vyprší',
    (a, d, s) => `V salóne ${s} máte bonusy v hodnote ${a}, ktorých platnosť vyprší ${d}.`,
  ],
  nl: ['Je bonus verloopt binnenkort', (a, d, s) => `Bij ${s} verloopt ${a} van je bonus op ${d}.`],
  ro: [
    'Bonusurile dvs. expiră curând',
    (a, d, s) => `La ${s} aveți bonusuri de ${a} care expiră pe ${d}.`,
  ],
  bg: [
    'Бонусите Ви скоро изтичат',
    (a, d, s) => `В ${s} имате ${a} в бонуси, които изтичат на ${d}.`,
  ],
  hr: ['Vaši bonusi uskoro istječu', (a, d, s) => `${s}: dio vaših bonusa (${a}) istječe ${d}.`],
  sl: [
    'Vaši bonusi bodo kmalu potekli',
    (a, d, s) => `${s}: bonusi v višini ${a} veljajo samo do ${d}.`,
  ],
  da: ['Din bonus udløber snart', (a, d, s) => `Hos ${s} har du ${a} i bonus, som udløber ${d}.`],
  sv: ['Din bonus går snart ut', (a, d, s) => `Hos ${s} har du ${a} i bonus som går ut ${d}.`],
  fi: ['Bonuksesi vanhenevat pian', (a, d, s) => `Salonki ${s}: bonuksistasi ${a} vanhenee ${d}.`],
  el: ['Τα μπόνους σας λήγουν σύντομα', (a, d, s) => `${s}: μπόνους ${a} λήγουν στις ${d}.`],
  hu: [
    'Bónuszai hamarosan lejárnak',
    (a, d, s) => `${s}: ${a} bónusza hamarosan lejár. Lejárat napja: ${d}.`,
  ],
};

export function renderPointsExpiringEmail(
  locale: Locale,
  input: {
    salonName: string;
    points: number;
    currency: string;
    expiresAt: Date;
    timeZone: string;
  },
): { subject: string; text: string } {
  const [subject, body] = salonWords(BONUS_EXPIRING, locale, input.timeZone, {
    es: ['Sus bonus vencen pronto', (a, d, s) => `En ${s}, ${a} de sus bonus vencen el ${d}.`],
  });
  const amount = formatPrice(input.points, input.currency, locale);
  const date = new Intl.DateTimeFormat(salonTag(LOCALE_TAGS[locale], input.timeZone), {
    timeZone: input.timeZone,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(input.expiresAt);
  // The Russian and Ukrainian year ends with a full stop of its own ("2027 г.").
  return { subject, text: body(amount, date, input.salonName).replace(/\.\.$/, '.') };
}
