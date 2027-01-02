import { americanWords } from '../../us';
import type { Locale } from '../../api';

/** Gift cards of salons in the USA: no end, and the salon may give a small rest in cash. */
export const usCardWords: Record<Locale, { noExpiration: string; cashOut: string }> = {
  pl: { noExpiration: 'Bez terminu ważności', cashOut: 'Reszta wypłacona gotówką' },
  uk: { noExpiration: 'Без терміну дії', cashOut: 'Залишок видано готівкою' },
  ru: { noExpiration: 'Без срока действия', cashOut: 'Остаток выдан деньгами' },
  en: { noExpiration: 'No expiration', cashOut: 'Balance paid out in cash' },
  tr: { noExpiration: 'Süresiz', cashOut: 'Kalan tutar nakit ödendi' },
  sq: { noExpiration: 'Pa afat', cashOut: 'Shuma e mbetur u dha me para në dorë' },
  lt: { noExpiration: 'Be galiojimo termino', cashOut: 'Likutis išmokėtas grynaisiais' },
  de: { noExpiration: 'Unbegrenzt gültig', cashOut: 'Restguthaben bar ausgezahlt' },
  fr: { noExpiration: 'Sans date limite', cashOut: 'Solde versé en espèces' },
  es: americanWords(
    { noExpiration: 'Sin fecha de caducidad', cashOut: 'Saldo entregado en efectivo' },
    { noExpiration: 'Sin fecha de vencimiento' },
  ),
  it: { noExpiration: 'Senza scadenza', cashOut: 'Saldo restituito in contanti' },
  pt: { noExpiration: 'Sem prazo de validade', cashOut: 'Saldo entregue em dinheiro' },
  lv: { noExpiration: 'Bez termiņa', cashOut: 'Atlikums izmaksāts skaidrā naudā' },
  et: { noExpiration: 'Tähtajatu', cashOut: 'Jääk makstud välja sularahas' },
  cs: { noExpiration: 'Bez omezení platnosti', cashOut: 'Zůstatek vyplacen v hotovosti' },
  sk: { noExpiration: 'Bez obmedzenia platnosti', cashOut: 'Zostatok vyplatený v hotovosti' },
  nl: { noExpiration: 'Onbeperkt geldig', cashOut: 'Restbedrag contant uitbetaald' },
  ro: { noExpiration: 'Fără termen', cashOut: 'Restul plătit în numerar' },
  bg: { noExpiration: 'Без срок', cashOut: 'Остатъкът е изплатен в брой' },
  hr: { noExpiration: 'Bez roka valjanosti', cashOut: 'Ostatak isplaćen u gotovini' },
  sl: { noExpiration: 'Brez datuma poteka', cashOut: 'Ostanek izplačan v gotovini' },
  da: { noExpiration: 'Ingen udløbsdato', cashOut: 'Restbeløb udbetalt kontant' },
  sv: { noExpiration: 'Inget slutdatum', cashOut: 'Återstående belopp utbetalt kontant' },
  fi: { noExpiration: 'Ei päättymispäivää', cashOut: 'Loppusumma maksettu käteisenä' },
  el: { noExpiration: 'Χωρίς ημερομηνία λήξης', cashOut: 'Το υπόλοιπο δόθηκε σε μετρητά' },
  hu: { noExpiration: 'Nincs lejárati dátum', cashOut: 'Maradék készpénzben kifizetve' },
};
