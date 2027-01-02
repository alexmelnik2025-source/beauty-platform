import type { Locale } from '../lib/i18n/languages';

/** "Stan" in the address of a salon in the USA (owner's "yes" of 01.01.2027). */
export const stateWords: Record<Locale, { state: string; choose: string; hint: string }> = {
  pl: {
    state: 'Stan',
    choose: 'Wybierz stan.',
    hint: 'Strefa czasowa ustawi się według stanu. Można ją zmienić.',
  },
  en: {
    state: 'State',
    choose: 'Choose a state.',
    hint: 'The time zone is set from the state. You can change it.',
  },
  uk: {
    state: 'Штат',
    choose: 'Виберіть штат.',
    hint: 'Часовий пояс встановиться за штатом. Його можна змінити.',
  },
  ru: {
    state: 'Штат',
    choose: 'Выберите штат.',
    hint: 'Часовой пояс установится по штату. Его можно изменить.',
  },
  lt: {
    state: 'Valstija',
    choose: 'Pasirinkite valstiją.',
    hint: 'Laiko juosta nustatoma pagal valstiją. Ją galima pakeisti.',
  },
  de: {
    state: 'Bundesstaat',
    choose: 'Wählen Sie einen Bundesstaat.',
    hint: 'Die Zeitzone richtet sich nach dem Bundesstaat. Sie können sie ändern.',
  },
  fr: {
    state: 'État',
    choose: 'Choisissez un État.',
    hint: 'Le fuseau horaire suit l’État. Vous pouvez le modifier.',
  },
  es: {
    state: 'Estado',
    choose: 'Elija un estado.',
    hint: 'La zona horaria se ajusta según el estado. Puede cambiarla.',
  },
  it: {
    state: 'Stato',
    choose: 'Scelga uno Stato.',
    hint: 'Il fuso orario segue lo Stato. Può cambiarlo.',
  },
  pt: {
    state: 'Estado',
    choose: 'Escolha um estado.',
    hint: 'O fuso horário é definido pelo estado. Pode alterá-lo.',
  },
  lv: {
    state: 'Štats',
    choose: 'Izvēlieties štatu.',
    hint: 'Laika josla tiek iestatīta pēc štata. To var mainīt.',
  },
  et: {
    state: 'Osariik',
    choose: 'Valige osariik.',
    hint: 'Ajavöönd määratakse osariigi järgi. Seda saab muuta.',
  },
  cs: {
    state: 'Stát USA',
    choose: 'Vyberte stát USA.',
    hint: 'Časové pásmo se nastaví podle státu. Můžete ho změnit.',
  },
  sk: {
    state: 'Štát USA',
    choose: 'Vyberte štát USA.',
    hint: 'Časové pásmo sa nastaví podľa štátu. Môžete ho zmeniť.',
  },
  nl: {
    state: 'Staat',
    choose: 'Kies een staat.',
    hint: 'De tijdzone volgt de staat. U kunt deze wijzigen.',
  },
  ro: {
    state: 'Stat',
    choose: 'Alegeți un stat.',
    hint: 'Fusul orar se stabilește după stat. Îl puteți schimba.',
  },
  bg: {
    state: 'Щат',
    choose: 'Изберете щат.',
    hint: 'Часовата зона се задава според щата. Можете да я промените.',
  },
  hr: {
    state: 'Savezna država',
    choose: 'Odaberite saveznu državu.',
    hint: 'Vremenska zona postavlja se prema saveznoj državi. Možete je promijeniti.',
  },
  sl: {
    state: 'Zvezna država',
    choose: 'Izberite zvezno državo.',
    hint: 'Časovni pas se nastavi glede na zvezno državo. Lahko ga spremenite.',
  },
  da: {
    state: 'Delstat',
    choose: 'Vælg en delstat.',
    hint: 'Tidszonen følger delstaten. Du kan ændre den.',
  },
  sv: {
    state: 'Delstat',
    choose: 'Välj en delstat.',
    hint: 'Tidszonen följer delstaten. Du kan ändra den.',
  },
  fi: {
    state: 'Osavaltio',
    choose: 'Valitse osavaltio.',
    hint: 'Aikavyöhyke tulee osavaltion mukaan. Voit vaihtaa sen.',
  },
  el: {
    state: 'Πολιτεία',
    choose: 'Επιλέξτε πολιτεία.',
    hint: 'Η ζώνη ώρας ορίζεται από την πολιτεία. Μπορείτε να την αλλάξετε.',
  },
  hu: {
    state: 'Állam',
    choose: 'Válasszon államot.',
    hint: 'Az időzóna az állam szerint áll be. Módosítható.',
  },
  sq: {
    state: 'Shteti (SHBA)',
    choose: 'Zgjidhni shtetin.',
    hint: 'Zona orare caktohet sipas shtetit. Mund ta ndryshoni.',
  },
  tr: {
    state: 'Eyalet',
    choose: 'Bir eyalet seçin.',
    hint: 'Saat dilimi eyalete göre ayarlanır. Değiştirebilirsiniz.',
  },
};
