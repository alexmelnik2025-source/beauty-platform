import type { Locale } from '../api';

/** Booking the same again: the nearest times, and the wishes taken from the last visit. */
export const rebookWords = {
  pl: {
    lead: 'Ta sama usługa i specjalista. Najbliższe terminy:',
    other: 'Inny termin',
    lastTime: 'jak ostatnio',
  },
  en: {
    lead: 'Same service and specialist. Nearest times:',
    other: 'Another time',
    lastTime: 'same as last time',
  },
  uk: {
    lead: 'Та сама послуга й майстер. Найближчий час:',
    other: 'Інший час',
    lastTime: 'як минулого разу',
  },
  ru: {
    lead: 'Та же услуга и мастер. Ближайшее время:',
    other: 'Другое время',
    lastTime: 'как в прошлый раз',
  },
  tr: {
    lead: 'Aynı hizmet ve uzman. En yakın saatler:',
    other: 'Başka bir saat',
    lastTime: 'geçen seferki gibi',
  },
  sq: {
    lead: 'I njëjti shërbim dhe specialist. Oraret më të afërta:',
    other: 'Orë tjetër',
    lastTime: 'si herën e fundit',
  },
  lt: {
    lead: 'Ta pati paslauga ir specialistas. Artimiausi laikai:',
    other: 'Kitas laikas',
    lastTime: 'kaip praėjusį kartą',
  },
  de: {
    lead: 'Gleiche Leistung, gleiche Fachkraft. Nächste freie Termine:',
    other: 'Anderer Termin',
    lastTime: 'wie beim letzten Mal',
  },
  fr: {
    lead: 'Même prestation, même spécialiste. Prochains créneaux\u00a0:',
    other: 'Autre créneau',
    lastTime: 'comme la dernière fois',
  },
  es: {
    lead: 'El mismo servicio y especialista. Horas más próximas:',
    other: 'Otra hora',
    lastTime: 'como la última vez',
  },
  it: {
    lead: 'Stesso servizio e specialista. Primi orari liberi:',
    other: 'Altro orario',
    lastTime: 'come l’ultima volta',
  },
  pt: {
    lead: 'O mesmo serviço e especialista. Próximos horários:',
    other: 'Outro horário',
    lastTime: 'como da última vez',
  },
  lv: {
    lead: 'Tas pats pakalpojums un speciālists. Tuvākie laiki:',
    other: 'Cits laiks',
    lastTime: 'kā iepriekšējā reizē',
  },
  et: {
    lead: 'Sama teenus ja spetsialist. Lähimad ajad:',
    other: 'Muu aeg',
    lastTime: 'nagu eelmisel korral',
  },
  cs: {
    lead: 'Stejná služba i specialista. Nejbližší termíny:',
    other: 'Jiný termín',
    lastTime: 'jako minule',
  },
  sk: {
    lead: 'Rovnaká služba aj špecialista. Najbližšie termíny:',
    other: 'Iný termín',
    lastTime: 'ako naposledy',
  },
  nl: {
    lead: 'Dezelfde behandeling en specialist. Eerste vrije tijden:',
    other: 'Andere tijd',
    lastTime: 'zoals vorige keer',
  },
  ro: {
    lead: 'Același serviciu și specialist. Cele mai apropiate ore:',
    other: 'Altă oră',
    lastTime: 'ca data trecută',
  },
  bg: {
    lead: 'Същата услуга и същият специалист. Най-близки часове:',
    other: 'Друг час',
    lastTime: 'както миналия път',
  },
  hr: {
    lead: 'Ista usluga i djelatnik. Najbliži termini:',
    other: 'Drugi termin',
    lastTime: 'kao prošli put',
  },
  sl: {
    lead: 'Ista storitev in izvajalec. Najbližji termini:',
    other: 'Drug termin',
    lastTime: 'kot zadnjič',
  },
  da: {
    lead: 'Samme behandling og behandler. Næste ledige tider:',
    other: 'En anden tid',
    lastTime: 'som sidste gang',
  },
  sv: {
    lead: 'Samma tjänst och specialist. Närmaste tider:',
    other: 'Annan tid',
    lastTime: 'som förra gången',
  },
  fi: {
    lead: 'Sama palvelu ja tekijä. Lähimmät ajat:',
    other: 'Muu aika',
    lastTime: 'kuten viimeksi',
  },
  el: {
    lead: 'Ίδια υπηρεσία και ίδιος ειδικός. Πλησιέστερες ώρες:',
    other: 'Άλλη ώρα',
    lastTime: 'όπως την προηγούμενη φορά',
  },
  hu: {
    lead: 'Ugyanaz a szolgáltatás és szakember. Legközelebbi időpontok:',
    other: 'Másik időpont',
    lastTime: 'mint legutóbb',
  },
} satisfies Record<Locale, Record<'lead' | 'other' | 'lastTime', string>>;
