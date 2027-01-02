import { speakAmerican } from './americanWords';
import { DICTIONARIES, LOCALES, type Dictionary } from './i18n';
import { dayReportWords } from './screens/dayReportWords';

export function gridUnpaidLabel(t: Dictionary) {
  const locale = LOCALES.find((locale) => DICTIONARIES[locale].visit === t.visit) ?? 'pl';
  return t.visit.status.completed + ' · ' + dayReportWords[locale].unpaid;
}

const cancelled = {
  pl: 'Anulowano zmianę. Poprzedni termin pozostaje bez zmian.',
  en: 'Change cancelled. The original time and specialist are unchanged.',
  ru: 'Изменение отменено. Время и мастер остались прежними.',
  uk: 'Зміну скасовано. Час і майстер залишилися без змін.',
  lt: 'Pakeitimas atšauktas. Ankstesnis laikas lieka.',
  de: 'Änderung abgebrochen. Der bisherige Termin bleibt unverändert.',
  fr: 'Modification annulée. Le rendez-vous reste inchangé.',
  es: 'Cambio anulado. La cita sigue como estaba.',
  it: 'Modifica annullata. L’appuntamento resta invariato.',
  pt: 'Alteração cancelada. A marcação mantém-se como estava.',
  lv: 'Izmaiņa atcelta. Iepriekšējais laiks nemainās.',
  et: 'Muudatus on tühistatud. Endine aeg jääb kehtima.',
  cs: 'Změna je zrušená. Původní termín zůstává.',
  sk: 'Zmena je zrušená. Pôvodný termín zostáva bez zmeny.',
  nl: 'Wijziging geannuleerd. De oorspronkelijke tijd en specialist blijven hetzelfde.',
  ro: 'Modificare anulată. Ora și specialistul rămân neschimbate.',
  bg: 'Промяната е отменена. Предишният час остава същият.',
  hr: 'Promjena je otkazana. Prijašnji termin ostaje isti.',
  sl: 'Sprememba je preklicana. Prejšnji termin ostane nespremenjen.',
  da: 'Ændringen er annulleret. Den oprindelige tid er uændret.',
  sv: 'Ändringen avbröts. Den tidigare tiden gäller fortfarande.',
  fi: 'Muutos peruttiin. Aiempi aika pysyy ennallaan.',
  el: 'Η αλλαγή ακυρώθηκε. Η αρχική ώρα παραμένει ως έχει.',
  hu: 'Módosítás megszakítva. Az eredeti időpont változatlan marad.',
};

export function gridEditCancelled(t: Dictionary) {
  return cancelled[LOCALES.find((locale) => DICTIONARIES[locale] === t) ?? 'pl'];
}

speakAmerican(cancelled, {
  en: 'Change canceled. The original time and specialist are unchanged.',
});

const undo = {
  pl: 'Cofnij',
  en: 'Undo',
  ru: 'Вернуть',
  uk: 'Повернути',
  lt: 'Anuliuoti',
  de: 'Rückgängig',
  fr: 'Annuler',
  es: 'Deshacer',
  it: 'Annulla',
  pt: 'Desfazer',
  lv: 'Atsaukt',
  et: 'Võta tagasi',
  cs: 'Zpět',
  sk: 'Späť',
  nl: 'Ongedaan maken',
  ro: 'Anulează',
  bg: 'Върни',
  hr: 'Poništi',
  sl: 'Razveljavi',
  da: 'Fortryd',
  sv: 'Ångra',
  fi: 'Kumoa',
  el: 'Αναίρεση',
  hu: 'Visszavonás',
};

export function gridUndo(t: Dictionary) {
  return undo[LOCALES.find((locale) => DICTIONARIES[locale] === t) ?? 'pl'];
}
