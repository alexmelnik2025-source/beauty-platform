function words(title: string, link: string, unlink: string, overlaps: string) {
  return { title, link, unlink, overlaps };
}

export const staffCalendarWords = {
  pl: words('Pracuje też w:', 'Połącz kalendarze', 'Rozłącz kalendarze', 'Nakładające się terminy'),
  uk: words(
    'Також працює у філії',
    'Пов’язати календарі',
    'Роз’єднати календарі',
    'Збіги в розкладі',
  ),
  ru: words(
    'Также работает в филиале',
    'Связать календари',
    'Разъединить календари',
    'Пересечения в расписании',
  ),
  en: words('Also works at', 'Link calendars', 'Unlink calendars', 'Overlapping times'),
  lt: words('Taip pat dirba', 'Susieti kalendorius', 'Atsieti kalendorius', 'Sutampantis laikas'),
  de: words('Arbeitet auch in', 'Kalender verknüpfen', 'Verknüpfung aufheben', 'Überschneidungen'),
  fr: words(
    'Travaille aussi à',
    'Associer les agendas',
    'Dissocier les agendas',
    'Créneaux qui se chevauchent',
  ),
  es: words(
    'También trabaja en',
    'Vincular calendarios',
    'Desvincular calendarios',
    'Horarios que se solapan',
  ),
  it: words('Lavora anche presso', 'Collega calendari', 'Scollega calendari', 'Orari sovrapposti'),
  pt: words(
    'Também trabalha em',
    'Associar calendários',
    'Desassociar calendários',
    'Horários sobrepostos',
  ),
  lv: words('Strādā arī filiālē', 'Saistīt kalendārus', 'Atvienot kalendārus', 'Laiki pārklājas'),
  et: words('Töötab ka esinduses', 'Seo kalendrid', 'Eemalda kalendrite seos', 'Kattuvad ajad'),
  cs: words(
    'Pracuje také v pobočce',
    'Propojit kalendáře',
    'Odpojit kalendáře',
    'Překrývající se termíny',
  ),
  sk: words(
    'Pracuje aj v pobočke',
    'Prepojiť kalendáre',
    'Odpojiť kalendáre',
    'Prekrývajúce sa termíny',
  ),
  nl: words('Werkt ook bij', 'Agenda’s koppelen', 'Agenda’s ontkoppelen', 'Overlappende tijden'),
  ro: words(
    'Lucrează și la',
    'Conectează calendarele',
    'Deconectează calendarele',
    'Intervale suprapuse',
  ),
  bg: words('Работи и в', 'Свържи календарите', 'Раздели календарите', 'Застъпващи се часове'),
  hr: words('Radi i u poslovnici', 'Poveži kalendare', 'Odvoji kalendare', 'Preklapanja termina'),
  sl: words(
    'Dela tudi v poslovalnici',
    'Poveži koledarja',
    'Razdruži koledarja',
    'Prekrivanje terminov',
  ),
  da: words('Arbejder også hos', 'Forbind kalendere', 'Fjern forbindelsen', 'Overlappende tider'),
  sv: words('Arbetar också på', 'Länka kalendrar', 'Koppla från kalendrar', 'Överlappande tider'),
  fi: words(
    'Työskentelee myös toimipisteessä',
    'Yhdistä kalenterit',
    'Poista kalenterien linkitys',
    'Päällekkäiset ajat',
  ),
  el: words(
    'Εργάζεται επίσης στο',
    'Σύνδεση ημερολογίων',
    'Αποσύνδεση ημερολογίων',
    'Επικαλυπτόμενες ώρες',
  ),
  hu: words(
    'Itt is dolgozik',
    'Naptárak összekapcsolása',
    'Naptárak szétválasztása',
    'Átfedő időpontok',
  ),
  tr: words('Ayrıca çalıştığı şube', 'Takvimleri bağla', 'Takvimleri ayır', 'Çakışan saatler'),
  sq: words('Punon edhe në', 'Lidh kalendarët', 'Shkëput kalendarët', 'Oraret që mbivendosen'),
};
