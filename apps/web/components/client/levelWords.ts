import type { Locale } from '@/lib/i18n';

/** N26: the client's tier and what it gives; the same words as in the client's app. */
export const levelWords = {
  pl: {
    times: 'bonusy {times}',
    discount: 'rabat {percent}',
    note: 'Rabat poziomu dolicza salon przy płatności. Gdy trwa akcja, dostajesz większy bonus z dwóch, nie oba.',
  },
  uk: {
    times: 'бонуси {times}',
    discount: 'знижка {percent}',
    note: 'Знижку рівня додає салон під час оплати. Під час акції ви отримуєте більший бонус із двох, а не обидва.',
  },
  ru: {
    times: 'бонусы {times}',
    discount: 'скидка {percent}',
    note: 'Скидку уровня добавляет салон при оплате. Во время акции вы получаете больший бонус из двух, а не оба.',
  },
  en: {
    times: 'bonuses {times}',
    discount: '{percent} off',
    note: 'The salon adds the tier discount at payment. During a promotion you get the larger of the two bonuses, not both.',
  },
  tr: {
    times: 'bonuslar {times}',
    discount: '{percent} indirim',
    note: 'Seviye indirimini ödeme sırasında salon uygular. Kampanya varken iki bonustan büyük olanı alırsınız, ikisini birden değil.',
  },
  sq: {
    times: 'bonuse {times}',
    discount: 'zbritje {percent}',
    note: 'Zbritjen e nivelit e shton salloni gjatë pagesës. Gjatë një oferte merrni bonusin më të madh nga të dy, jo të dy.',
  },
  lt: {
    times: 'bonusai {times}',
    discount: 'nuolaida {percent}',
    note: 'Lygio nuolaidą salonas pritaiko mokant. Per akciją gaunate didesnį iš dviejų bonusų, o ne abu.',
  },
  de: {
    times: 'Boni {times}',
    discount: '{percent} Rabatt',
    note: 'Den Stufenrabatt berücksichtigt der Salon bei der Zahlung. Bei einer Aktion erhalten Sie den höheren der beiden Boni, nicht beide.',
  },
  fr: {
    times: 'bonus {times}',
    discount: 'remise {percent}',
    note: 'Le salon applique la remise du niveau au paiement. Lors d’une promotion, vous recevez le plus élevé des deux bonus, pas les deux.',
  },
  es: {
    times: 'bonos {times}',
    discount: 'descuento {percent}',
    note: 'El salón aplica el descuento del nivel al pagar. Durante una promoción recibe el mayor de los dos bonos, no ambos.',
  },
  it: {
    times: 'bonus {times}',
    discount: 'sconto {percent}',
    note: 'Lo sconto del livello viene applicato dal salone al pagamento. Durante una promozione riceve il maggiore dei due bonus, non entrambi.',
  },
  pt: {
    times: 'bónus {times}',
    discount: 'desconto {percent}',
    note: 'O salão aplica o desconto do nível no pagamento. Durante uma promoção recebe o maior dos dois bónus, não ambos.',
  },
  lv: {
    times: 'bonusi {times}',
    discount: 'atlaide {percent}',
    note: 'Līmeņa atlaidi salons pieskaita pie maksājuma. Akcijas laikā saņemat lielāko no diviem bonusiem, nevis abus.',
  },
  et: {
    times: 'boonused {times}',
    discount: 'soodustus {percent}',
    note: 'Taseme soodustuse lisab salong maksmisel. Kampaania ajal saate kahest boonusest suurema, mitte mõlemad.',
  },
  cs: {
    times: 'bonusy {times}',
    discount: 'sleva {percent}',
    note: 'Slevu úrovně uplatní salon při platbě. Při akci dostanete vyšší ze dvou bonusů, ne oba.',
  },
  sk: {
    times: 'bonusy {times}',
    discount: 'zľava {percent}',
    note: 'Zľavu úrovne uplatní salón pri platbe. Pri akcii dostanete vyšší z dvoch bonusov, nie oba.',
  },
  nl: {
    times: 'bonussen {times}',
    discount: '{percent} korting',
    note: 'De salon past de niveaukorting toe bij het betalen. Bij een actie krijgt u de hoogste van de twee bonussen, niet beide.',
  },
  ro: {
    times: 'bonusuri {times}',
    discount: 'reducere {percent}',
    note: 'Reducerea nivelului este aplicată de salon la plată. La o promoție primiți bonusul mai mare dintre cele două, nu pe ambele.',
  },
  bg: {
    times: 'бонуси {times}',
    discount: 'отстъпка {percent}',
    note: 'Отстъпката за нивото се прилага от салона при плащане. При акция получавате по-големия от двата бонуса, не и двата.',
  },
  hr: {
    times: 'bonusi {times}',
    discount: 'popust {percent}',
    note: 'Popust razine salon obračunava pri plaćanju. Tijekom akcije dobivate veći od dva bonusa, a ne oba.',
  },
  sl: {
    times: 'bonusi {times}',
    discount: 'popust {percent}',
    note: 'Popust ravni salon upošteva ob plačilu. Ob akciji dobite višjega od dveh bonusov, ne obeh.',
  },
  da: {
    times: 'bonus {times}',
    discount: '{percent} rabat',
    note: 'Salonen trækker niveaurabatten fra ved betaling. Under en kampagne får du den største af de to bonusser, ikke begge.',
  },
  sv: {
    times: 'bonus {times}',
    discount: '{percent} rabatt',
    note: 'Salongen drar av nivårabatten vid betalning. Under en kampanj får du den större av de två bonusarna, inte båda.',
  },
  fi: {
    times: 'bonukset {times}',
    discount: 'alennus {percent}',
    note: 'Salonki lisää tasoalennuksen maksun yhteydessä. Kampanjan aikana saat suuremman kahdesta bonuksesta, et molempia.',
  },
  el: {
    times: 'μπόνους {times}',
    discount: 'έκπτωση {percent}',
    note: 'Την έκπτωση του επιπέδου την προσθέτει το κομμωτήριο στην πληρωμή. Σε προσφορά παίρνετε το μεγαλύτερο από τα δύο μπόνους, όχι και τα δύο.',
  },
  hu: {
    times: 'bónusz {times}',
    discount: 'kedvezmény {percent}',
    note: 'A szint kedvezményét a szalon fizetéskor számítja be. Akció idején a két bónusz közül a nagyobbat kapja, nem mindkettőt.',
  },
} satisfies Record<Locale, Record<string, string>>;
