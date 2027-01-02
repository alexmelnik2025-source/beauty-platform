import { americanWords } from '../us';

/** What the specialist used at a visit, and the short "Put aside" on a product. */
export const usedLabels = {
  pl: { title: 'Użyte podczas Twojej wizyty', reserve: 'Odłóż' },
  uk: { title: 'Використано під час вашого візиту', reserve: 'Відкласти' },
  en: americanWords(
    { title: 'Used during your visit', reserve: 'Put aside' },
    { reserve: 'Set aside' },
  ),
  ru: { title: 'Использовано во время вашего визита', reserve: 'Отложить' },
  tr: { title: 'Ziyaretinizde kullanılanlar', reserve: 'Ayırt' },
  sq: { title: 'Përdorur gjatë vizitës suaj', reserve: 'Rezervo' },
  lt: {
    title: 'Naudota per Jūsų vizitą',
    reserve: 'Atidėti',
  },
  de: {
    title: 'Bei Ihrem Termin verwendet',
    reserve: 'Zurücklegen',
  },
  fr: {
    title: 'Utilisé pendant votre rendez-vous',
    reserve: 'Mettre de côté',
  },
  es: {
    title: 'Usado en su cita',
    reserve: 'Apartar',
  },
  it: {
    title: 'Usati durante l’appuntamento',
    reserve: 'Metti da parte',
  },
  pt: {
    title: 'Usado na sua visita',
    reserve: 'Reservar',
  },
  lv: { title: 'Izmantots Jūsu vizītē', reserve: 'Atlikt' },
  et: { title: 'Teie visiidil kasutati', reserve: 'Pane kõrvale' },
  cs: { title: 'Použito při vaší návštěvě', reserve: 'Odložit' },
  sk: { title: 'Použité pri vašej návšteve', reserve: 'Odložiť' },
  nl: { title: 'Gebruikt bij je afspraak', reserve: 'Apart leggen' },
  ro: { title: 'Folosite la programarea dvs.', reserve: 'Pune deoparte' },
  bg: { title: 'Използвани при посещението Ви', reserve: 'Отделяне' },
  hr: { title: 'Korišteno na vašem terminu', reserve: 'Odvoji' },
  sl: { title: 'Uporabljeno na vašem terminu', reserve: 'Odloži' },
  da: { title: 'Brugt ved dit besøg', reserve: 'Læg til side' },
  sv: { title: 'Användes vid ditt besök', reserve: 'Lägg undan' },
  fi: { title: 'Käynnilläsi käytetty', reserve: 'Varaa' },
  el: { title: 'Χρησιμοποιήθηκαν στο ραντεβού σας', reserve: 'Κράτηση' },
  hu: { title: 'A látogatásakor használtuk', reserve: 'Félretétel' },
};
