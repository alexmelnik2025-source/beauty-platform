import { speakAmerican } from './americanWords';
import { en } from './locales/en';
import { enUS } from './locales/enUS';
import { es } from './locales/es';
import { esUS } from './locales/esUS';
import type { Locale } from './api';
import { DICTIONARIES, type Dictionary } from './i18n';
import { pluralForm } from './plural';

export const loyaltyWords = {
  pl: DICTIONARIES.pl.loyalty.editor,
  en: en.loyalty.editor,
  uk: DICTIONARIES.uk.loyalty.editor,
  ru: DICTIONARIES.ru.loyalty.editor,
  lt: DICTIONARIES.lt.loyalty.editor,
  de: DICTIONARIES.de.loyalty.editor,
  fr: DICTIONARIES.fr.loyalty.editor,
  es: es.loyalty.editor,
  it: DICTIONARIES.it.loyalty.editor,
  pt: DICTIONARIES.pt.loyalty.editor,
  lv: DICTIONARIES.lv.loyalty.editor,
  et: DICTIONARIES.et.loyalty.editor,
  cs: DICTIONARIES.cs.loyalty.editor,
  sk: DICTIONARIES.sk.loyalty.editor,
  nl: DICTIONARIES.nl.loyalty.editor,
  ro: DICTIONARIES.ro.loyalty.editor,
  bg: DICTIONARIES.bg.loyalty.editor,
  hr: DICTIONARIES.hr.loyalty.editor,
  sl: DICTIONARIES.sl.loyalty.editor,
  da: DICTIONARIES.da.loyalty.editor,
  sv: DICTIONARIES.sv.loyalty.editor,
  fi: DICTIONARIES.fi.loyalty.editor,
  el: DICTIONARIES.el.loyalty.editor,
  hu: DICTIONARIES.hu.loyalty.editor,
} satisfies Record<Locale, Dictionary['loyalty']['editor']>;

speakAmerican(loyaltyWords, { en: enUS.loyalty?.editor, es: esUS.loyalty?.editor });

export const groupHintWithoutRate = {
  pl: 'Usługa może być tylko w jednej grupie. Po odznaczeniu wraca do grupy „Wszystkie pozostałe usługi”.',
  en: 'Each service belongs to one group. Uncheck it to return it to “All other services”.',
  uk: 'Послуга може бути лише в одній групі. Зніміть позначку, щоб повернути її до групи «Усі інші послуги».',
  ru: 'Услуга может быть только в одной группе. Снимите отметку, чтобы вернуть её в группу «Все остальные услуги».',
  lt: 'Paslauga gali būti tik vienoje grupėje. Nužymėta ji grįžta į grupę „Visos kitos paslaugos“.',
  de: 'Eine Leistung kann nur in einer Gruppe sein. Wird sie abgewählt, kehrt sie in die Gruppe „Alle übrigen Leistungen“ zurück.',
  fr: 'Une prestation ne peut être que dans un seul groupe. Décochée, elle revient dans « Toutes les autres prestations ».',
  es: 'Cada servicio puede estar solo en un grupo. Al desmarcarlo, vuelve al grupo «Resto de servicios».',
  it: 'Un servizio può stare in un solo gruppo. Se lo deseleziona, torna nel gruppo «Tutti gli altri servizi».',
  pt: 'Cada serviço só pode estar num grupo. Ao desmarcar, volta ao grupo «Todos os outros serviços».',
  lv: 'Pakalpojums var būt tikai vienā grupā. Noņemot atzīmi, tas atgriežas grupā „Visi pārējie pakalpojumi”.',
  et: 'Teenus saab olla ainult ühes rühmas. Märke eemaldamisel läheb see tagasi rühma „Kõik muud teenused“.',
  cs: 'Služba může být jen v jedné skupině. Když ji odškrtnete, vrátí se do skupiny „Všechny ostatní služby“.',
  sk: 'Služba môže byť len v jednej skupine. Keď ju odznačíte, vráti sa do skupiny „Všetky ostatné služby“.',
  nl: 'Elke behandeling hoort bij één groep. Vink je hem uit, dan gaat hij terug naar “Alle andere behandelingen”.',
  ro: 'Un serviciu poate fi într-un singur grup. Dacă îl debifați, revine în grupul „Toate celelalte servicii”.',
  bg: 'Услугата може да е само в една група. Ако махнете отметката, се връща в групата „Всички останали услуги“.',
  hr: 'Usluga može biti samo u jednoj grupi. Ako je odznačite, vraća se u grupu „Sve ostale usluge”.',
  sl: 'Storitev je lahko samo v eni skupini. Če jo odznačite, se vrne v skupino »Vse druge storitve«.',
  da: 'En behandling kan kun være i én gruppe. Fjern markeringen for at flytte den tilbage til »Alle andre behandlinger«.',
  sv: 'En tjänst kan bara ingå i en grupp. Avmarkerar du den går den tillbaka till ”Alla övriga tjänster”.',
  fi: 'Palvelu voi olla vain yhdessä ryhmässä. Kun poistat valinnan, se palaa ryhmään ”Kaikki muut palvelut”.',
  el: 'Κάθε υπηρεσία ανήκει σε μία μόνο ομάδα. Αν την αποεπιλέξετε, επιστρέφει στην ομάδα «Όλες οι άλλες υπηρεσίες».',
  hu: 'Egy szolgáltatás csak egy csoportban lehet. Ha kiveszi a jelölést, visszakerül a „Minden más szolgáltatás” csoportba.',
} satisfies Record<Locale, string>;

export function loyaltyCount(
  locale: Locale,
  key: keyof Dictionary['loyalty']['counts'],
  n: number,
) {
  const form = pluralForm(locale, n);
  const words = DICTIONARIES[locale].loyalty.counts[key];
  return n + ' ' + words[form === 'one' || form === 'few' ? form : 'other'];
}
