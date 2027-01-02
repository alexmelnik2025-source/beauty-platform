import type { Locale, Prisma } from '../generated/prisma/client';
import type { MailMessage } from '../mail/mail.service';

export const PLATFORM_ACCESS_MAIL = 'salon_platform_access';

// Booking label, stopped, resumed, reason, reply limit. Market and InVib are product names.
const labels: Record<Locale, [string, string, string, string, string]> = {
  pl: [
    'Rezerwacje online',
    'Dostęp wstrzymany',
    'Dostęp przywrócony',
    'Powód',
    'Jako właściciel salonu możesz odpowiedzieć na tę decyzję jeden raz.',
  ],
  uk: [
    'Онлайн-запис',
    'Доступ призупинено',
    'Доступ відновлено',
    'Причина',
    'Власник салону може відповісти на це рішення один раз.',
  ],
  ru: [
    'Онлайн-запись',
    'Доступ приостановлен',
    'Доступ восстановлен',
    'Причина',
    'Владелец салона может ответить на это решение один раз.',
  ],
  en: [
    'Online booking',
    'Access suspended',
    'Access restored',
    'Reason',
    'The salon owner can reply to this decision once.',
  ],
  tr: [
    'Online rezervasyon',
    'Erişim askıya alındı',
    'Erişim yeniden açıldı',
    'Neden',
    'Salon sahibi bu karara bir kez yanıt verebilir.',
  ],
  sq: [
    'Rezervime online',
    'Qasja u pezullua',
    'Qasja u rikthye',
    'Arsyeja',
    'Pronari i sallonit mund t’i përgjigjet këtij vendimi një herë.',
  ],
  lt: [
    'Registracija internetu',
    'Prieiga sustabdyta',
    'Prieiga atkurta',
    'Priežastis',
    'Salono savininkas gali vieną kartą atsakyti į šį sprendimą.',
  ],
  de: [
    'Online-Buchung',
    'Zugang gesperrt',
    'Zugang wiederhergestellt',
    'Grund',
    'Der Saloninhaber kann einmal auf diese Entscheidung antworten.',
  ],
  fr: [
    'Réservation en ligne',
    'Accès suspendu',
    'Accès rétabli',
    'Motif',
    'Le propriétaire du salon peut répondre une fois à cette décision.',
  ],
  es: [
    'Reservas en línea',
    'Acceso suspendido',
    'Acceso restablecido',
    'Motivo',
    'El propietario del salón puede responder una vez a esta decisión.',
  ],
  it: [
    'Prenotazioni online',
    'Accesso sospeso',
    'Accesso ripristinato',
    'Motivo',
    'Il titolare del salone può rispondere una volta a questa decisione.',
  ],
  pt: [
    'Reservas online',
    'Acesso suspenso',
    'Acesso restabelecido',
    'Motivo',
    'O proprietário do salão pode responder uma vez a esta decisão.',
  ],
  lv: [
    'Pieraksts tiešsaistē',
    'Piekļuve apturēta',
    'Piekļuve atjaunota',
    'Iemesls',
    'Salona īpašnieks var vienreiz atbildēt uz šo lēmumu.',
  ],
  et: [
    'Veebibroneeringud',
    'Juurdepääs peatatud',
    'Juurdepääs taastatud',
    'Põhjus',
    'Salongi omanik saab sellele otsusele vastata ühe korra.',
  ],
  cs: [
    'Online rezervace',
    'Přístup pozastaven',
    'Přístup obnoven',
    'Důvod',
    'Majitel salonu může na toto rozhodnutí odpovědět jednou.',
  ],
  sk: [
    'Online rezervácie',
    'Prístup pozastavený',
    'Prístup obnovený',
    'Dôvod',
    'Majiteľ salónu môže na toto rozhodnutie odpovedať raz.',
  ],
  nl: [
    'Online boeken',
    'Toegang opgeschort',
    'Toegang hersteld',
    'Reden',
    'De saloneigenaar kan één keer op dit besluit reageren.',
  ],
  ro: [
    'Programări online',
    'Acces suspendat',
    'Acces restabilit',
    'Motiv',
    'Proprietarul salonului poate răspunde o singură dată la această decizie.',
  ],
  bg: [
    'Онлайн записване',
    'Достъпът е спрян',
    'Достъпът е възстановен',
    'Причина',
    'Собственикът на салона може да отговори на това решение веднъж.',
  ],
  hr: [
    'Online rezervacije',
    'Pristup je obustavljen',
    'Pristup je vraćen',
    'Razlog',
    'Vlasnik salona može jednom odgovoriti na ovu odluku.',
  ],
  sl: [
    'Spletne rezervacije',
    'Dostop je začasno ustavljen',
    'Dostop je obnovljen',
    'Razlog',
    'Lastnik salona lahko na to odločitev odgovori enkrat.',
  ],
  da: [
    'Onlinebooking',
    'Adgang suspenderet',
    'Adgang genoprettet',
    'Årsag',
    'Salonens ejer kan svare én gang på denne beslutning.',
  ],
  sv: [
    'Onlinebokning',
    'Åtkomst pausad',
    'Åtkomst återställd',
    'Orsak',
    'Salongens ägare kan svara en gång på detta beslut.',
  ],
  fi: [
    'Ajanvaraus verkossa',
    'Pääsy keskeytetty',
    'Pääsy palautettu',
    'Syy',
    'Salongin omistaja voi vastata tähän päätökseen kerran.',
  ],
  el: [
    'Διαδικτυακές κρατήσεις',
    'Αναστολή πρόσβασης',
    'Αποκατάσταση πρόσβασης',
    'Αιτία',
    'Ο ιδιοκτήτης του σαλονιού μπορεί να απαντήσει μία φορά σε αυτή την απόφαση.',
  ],
  hu: [
    'Online időpontfoglalás',
    'Hozzáférés felfüggesztve',
    'Hozzáférés visszaállítva',
    'Indok',
    'A szalon tulajdonosa egyszer válaszolhat erre a döntésre.',
  ],
};

export async function platformAccessMail(
  db: Prisma.TransactionClient,
  eventId: string,
): Promise<MailMessage[] | null> {
  const event = await db.platformAccessEvent.findUnique({
    where: { id: eventId },
    include: { location: { select: { name: true, organizationId: true } } },
  });
  if (!event || event.action === 'reply') return null;
  const owners = await db.membership.findMany({
    where: { organizationId: event.location.organizationId, role: 'owner', status: 'active' },
    select: { user: { select: { email: true, locale: true } } },
  });
  if (!owners.length) return null;
  return owners.map(({ user: { email, locale } }) => {
    const [booking, stop, resume, reason, reply] = labels[locale];
    const channel = { booking, market: 'Market', invib: 'InVib' }[event.channel];
    const stopped = event.action === 'stop';
    const subject = `${stopped ? stop : resume} — ${channel}`;
    return {
      to: email,
      lang: locale,
      subject,
      text: [
        event.location.name,
        subject,
        reason + ': ' + event.text,
        ...(stopped ? [reply] : []),
      ].join('\n\n'),
    };
  });
}
