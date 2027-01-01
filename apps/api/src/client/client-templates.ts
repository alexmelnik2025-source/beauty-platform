import type { Locale } from '../generated/prisma/client';

/**
 * Sign-in code email of the "My visits" client app. Polish is the reference text;
 * the other versions must be proofread by native speakers before the beta.
 */
const WORDS: Record<Locale, { subject: string; text: (code: string) => string }> = {
  pl: {
    subject: 'Kod logowania do Twoich wizyt',
    text: (code) =>
      `Kod: ${code}\n\nWpisz go, aby zobaczyć swoje wizyty we wszystkich salonach. Kod jest ważny 10 minut.\nJeśli to nie Ty, zignoruj tę wiadomość.`,
  },
  uk: {
    subject: 'Код входу до ваших візитів',
    text: (code) =>
      `Код: ${code}\n\nВведіть його, щоб побачити свої візити в усіх салонах. Код дійсний 10 хвилин.\nЯкщо це були не ви, проігноруйте цей лист.`,
  },
  ru: {
    subject: 'Код входа в ваши визиты',
    text: (code) =>
      `Код: ${code}\n\nВведите его, чтобы увидеть свои визиты во всех салонах. Код действует 10 минут.\nЕсли это были не вы, проигнорируйте это письмо.`,
  },
  en: {
    subject: 'Your sign-in code for My visits',
    text: (code) =>
      `Code: ${code}\n\nEnter it to see your appointments in all salons. The code is valid for 10 minutes.\nIf this wasn't you, ignore this email.`,
  },
  tr: {
    subject: 'Randevularım için giriş kodu',
    text: (code) =>
      `Kod: ${code}\n\nTüm salonlardaki randevularınızı görmek için bu kodu girin. Kod 10 dakika geçerlidir.\nBu siz değilseniz, bu e-postayı dikkate almayın.`,
  },
  sq: {
    subject: 'Kodi i hyrjes për takimet tuaja',
    text: (code) =>
      `Kodi: ${code}\n\nShkruajeni për të parë takimet tuaja në të gjitha sallonet. Kodi është i vlefshëm 10 minuta.\nNëse nuk ishit ju, injorojeni këtë email.`,
  },
  lt: {
    subject: 'Jūsų vizitų prisijungimo kodas',
    text: (code) =>
      `Kodas: ${code}\n\nĮveskite jį, kad matytumėte savo vizitus visuose salonuose. Kodas galioja 10 minučių.\nJei tai ne Jūs, nekreipkite dėmesio į šį laišką.`,
  },
  de: {
    subject: 'Ihr Anmeldecode für „Meine Termine“',
    text: (code) =>
      `Code: ${code}\n\nGeben Sie ihn ein, um Ihre Termine in allen Salons zu sehen. Der Code ist 10 Minuten gültig.\nFalls Sie das nicht waren, ignorieren Sie diese E-Mail.`,
  },
  fr: {
    subject: 'Votre code de connexion à vos rendez-vous',
    text: (code) =>
      `Code\u00a0: ${code}\n\nSaisissez-le pour voir vos rendez-vous dans tous les salons. Le code est valable 10 minutes.\nSi ce n’était pas vous, ignorez cet e-mail.`,
  },
  es: {
    subject: 'Su código de acceso a sus citas',
    text: (code) =>
      `Código: ${code}\n\nIntrodúzcalo para ver sus citas en todos los salones. El código es válido durante 10 minutos.\nSi no ha sido usted, ignore este correo.`,
  },
  it: {
    subject: 'Il codice di accesso ai Suoi appuntamenti',
    text: (code) =>
      `Codice: ${code}\n\nLo inserisca per vedere i Suoi appuntamenti in tutti i saloni. Il codice è valido per 10 minuti.\nSe non è stato Lei a richiederlo, ignori questa e-mail.`,
  },
  pt: {
    subject: 'O seu código de acesso às suas marcações',
    text: (code) =>
      `Código: ${code}\n\nIntroduza-o para ver as suas marcações em todos os salões. O código é válido durante 10 minutos.\nSe não foi o próprio a pedi-lo, ignore este e-mail.`,
  },
  lv: {
    subject: 'Pieslēgšanās kods sadaļai „Manas vizītes”',
    text: (code) =>
      `Kods: ${code}\n\nIevadiet to, lai redzētu savas vizītes visos salonos. Kods ir derīgs 10 minūtes.\nJa tas nebijāt Jūs, neņemiet vērā šo ziņu.`,
  },
  et: {
    subject: 'Sisselogimiskood – „Minu visiidid“',
    text: (code) =>
      `Kood: ${code}\n\nSisestage see, et näha oma visiite kõigis salongides. Kood kehtib 10 minutit.\nKui see polnud teie, jätke see kiri tähelepanuta.`,
  },
  cs: {
    subject: 'Přihlašovací kód do „Moje návštěvy“',
    text: (code) =>
      `Kód: ${code}\n\nZadejte ho a uvidíte své návštěvy ve všech salonech. Kód platí 10 minut.\nPokud to nejste vy, zprávu ignorujte.`,
  },
  sk: {
    subject: 'Prihlasovací kód do časti „Moje návštevy“',
    text: (code) =>
      `Kód: ${code}\n\nZadajte ho a uvidíte svoje návštevy vo všetkých salónoch. Kód platí 10 minút.\nAk ste o kód nežiadali, túto správu ignorujte.`,
  },
  nl: {
    subject: 'Inlogcode voor “Mijn afspraken”',
    text: (code) =>
      `Code: ${code}\n\nVul deze code in om je afspraken in alle salons te zien. De code is 10 minuten geldig.\nWas jij dit niet? Dan kun je deze e-mail negeren.`,
  },
  ro: {
    subject: 'Codul de conectare la „Programările mele”',
    text: (code) =>
      `Cod: ${code}\n\nIntroduceți-l ca să vă vedeți programările la toate saloanele. Codul este valabil 10 minute.\nDacă nu ați fost dvs., ignorați acest mesaj.`,
  },
  bg: {
    subject: 'Код за вход в „Моите посещения“',
    text: (code) =>
      `Код: ${code}\n\nВъведете го, за да видите посещенията си във всички салони. Кодът е валиден 10 минути.\nАко не сте Вие, не обръщайте внимание на това съобщение.`,
  },
  hr: {
    subject: 'Kod za prijavu u „Moje termine”',
    text: (code) =>
      `Kod: ${code}\n\nUnesite ga da vidite svoje termine u svim salonima. Kod vrijedi 10 minuta.\nAko to niste bili vi, zanemarite ovu poruku.`,
  },
  sl: {
    subject: 'Koda za prijavo v »Moji termini«',
    text: (code) =>
      `Koda: ${code}\n\nVnesite jo, da vidite svoje termine v vseh salonih. Koda velja 10 minut.\nČe to niste bili vi, prezrite to sporočilo.`,
  },
  da: {
    subject: 'Din kode til »Mine tider«',
    text: (code) =>
      `Kode: ${code}\n\nIndtast den for at se dine tider i alle saloner. Koden gælder i 10 minutter.\nHvis det ikke var dig, kan du se bort fra denne mail.`,
  },
  sv: {
    subject: 'Inloggningskod till Mina bokningar',
    text: (code) =>
      `Kod: ${code}\n\nAnge den för att se dina bokningar i alla salonger. Koden gäller i 10 minuter.\nOm det inte var du kan du bortse från det här mejlet.`,
  },
  fi: {
    subject: 'Kirjautumiskoodi: Omat varaukset',
    text: (code) =>
      `Koodi: ${code}\n\nAnna se, niin näet varauksesi kaikissa salongeissa. Koodi on voimassa 10 minuuttia.\nJos tämä et ollut sinä, jätä viesti huomiotta.`,
  },
  el: {
    subject: 'Κωδικός σύνδεσης για «Τα ραντεβού μου»',
    text: (code) =>
      `Κωδικός: ${code}\n\nΓράψτε τον για να δείτε τα ραντεβού σας σε όλα τα σαλόνια. Ο κωδικός ισχύει για 10 λεπτά.\nΑν δεν ήσασταν εσείς, αγνοήστε αυτό το μήνυμα.`,
  },
  hu: {
    subject: 'Bejelentkezési kód az időpontjaihoz',
    text: (code) =>
      `Kód: ${code}\n\nÍrja be, hogy minden szalonban lássa az időpontjait. A kód 10 percig érvényes.\nHa nem Ön kérte, hagyja figyelmen kívül ezt az üzenetet.`,
  },
};

export function renderClientCodeEmail(
  locale: Locale,
  code: string,
): { subject: string; text: string } {
  const w = WORDS[locale];
  return { subject: w.subject, text: w.text(code) };
}
