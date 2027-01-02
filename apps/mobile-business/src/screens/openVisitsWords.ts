import { speakAmerican } from '../americanWords';
import type { Locale } from '../api';
import type { PluralForm } from '../plural';

type Forms = Record<PluralForm, string>;
type Words = {
  /** After a number: the specialists of a day. */
  staff: Forms;
  left: Forms;
  all: string;
  filter: string;
  queue: string;
  step: string;
  capped: string;
};

/** «Закрыть визиты»: a day and its visits one after another. */
export const openVisitsWords: Record<Locale, Words> = {
  pl: {
    staff: {
      one: 'specjalista',
      few: 'specjalistów',
      many: 'specjalistów',
      other: 'specjalistów',
    },
    left: {
      one: 'Do rozliczenia została {n} wizyta.',
      few: 'Do rozliczenia zostały {n} wizyty.',
      many: 'Do rozliczenia zostało {n} wizyt.',
      other: 'Do rozliczenia zostało {n} wizyt.',
    },
    all: 'Wszystkie',
    filter: 'Specjalista',
    queue: 'Rozlicz po kolei',
    step: 'Wizyta {n} z {total}',
    capped: 'Wczytano {n} z {total}. Pozostałe pojawią się, gdy zamkniesz nowsze wizyty.',
  },
  en: {
    staff: {
      one: 'specialist',
      few: 'specialists',
      many: 'specialists',
      other: 'specialists',
    },
    left: {
      one: '{n} visit left to check out.',
      few: '{n} visits left to check out.',
      many: '{n} visits left to check out.',
      other: '{n} visits left to check out.',
    },
    all: 'All',
    filter: 'Specialist',
    queue: 'Check out one by one',
    step: 'Visit {n} of {total}',
    capped: 'Loaded {n} of {total}. The rest will appear once you close newer visits.',
  },
  uk: {
    staff: { one: 'майстер', few: 'майстри', many: 'майстрів', other: 'майстрів' },
    left: {
      one: 'Залишилося розрахувати {n} візит.',
      few: 'Залишилося розрахувати {n} візити.',
      many: 'Залишилося розрахувати {n} візитів.',
      other: 'Залишилося розрахувати {n} візитів.',
    },
    all: 'Усі',
    filter: 'Майстер',
    queue: 'Розрахувати по черзі',
    step: 'Візит {n} з {total}',
    capped: 'Завантажено {n} з {total}. Решта з’явиться, коли закриєте новіші візити.',
  },
  ru: {
    staff: { one: 'мастер', few: 'мастера', many: 'мастеров', other: 'мастеров' },
    left: {
      one: 'Осталось рассчитать {n} визит.',
      few: 'Осталось рассчитать {n} визита.',
      many: 'Осталось рассчитать {n} визитов.',
      other: 'Осталось рассчитать {n} визитов.',
    },
    all: 'Все',
    filter: 'Мастер',
    queue: 'Рассчитать по очереди',
    step: 'Визит {n} из {total}',
    capped: 'Загружено {n} из {total}. Остальные появятся, когда закроете более новые визиты.',
  },
  lt: {
    staff: {
      one: 'specialistas',
      few: 'specialistai',
      many: 'specialistų',
      other: 'specialistų',
    },
    left: {
      one: 'Liko užbaigti {n} vizitą.',
      few: 'Liko užbaigti {n} vizitus.',
      many: 'Liko užbaigti {n} vizitų.',
      other: 'Liko užbaigti {n} vizitų.',
    },
    all: 'Visi',
    filter: 'Specialistas',
    queue: 'Užbaigti iš eilės',
    step: 'Vizitas {n} iš {total}',
    capped: 'Įkelta {n} iš {total}. Likę vizitai atsiras, kai užbaigsite naujesnius.',
  },
  de: {
    staff: {
      one: 'Fachkraft',
      few: 'Fachkräfte',
      many: 'Fachkräfte',
      other: 'Fachkräfte',
    },
    left: {
      one: 'Noch {n} Termin abzurechnen.',
      few: 'Noch {n} Termine abzurechnen.',
      many: 'Noch {n} Termine abzurechnen.',
      other: 'Noch {n} Termine abzurechnen.',
    },
    all: 'Alle',
    filter: 'Fachkraft',
    queue: 'Nacheinander abrechnen',
    step: 'Termin {n} von {total}',
    capped:
      '{n} von {total} geladen. Die übrigen erscheinen, sobald Sie neuere Termine abschließen.',
  },
  fr: {
    staff: {
      one: 'spécialiste',
      few: 'spécialistes',
      many: 'spécialistes',
      other: 'spécialistes',
    },
    left: {
      one: 'Reste {n} rendez-vous à encaisser.',
      few: 'Restent {n} rendez-vous à encaisser.',
      many: 'Restent {n} rendez-vous à encaisser.',
      other: 'Restent {n} rendez-vous à encaisser.',
    },
    all: 'Tous',
    filter: 'Spécialiste',
    queue: 'Encaisser un par un',
    step: 'Rendez-vous {n} sur {total}',
    capped:
      '{n} sur {total} chargés. Les autres apparaîtront quand vous aurez clôturé les plus récents.',
  },
  es: {
    staff: {
      one: 'especialista',
      few: 'especialistas',
      many: 'especialistas',
      other: 'especialistas',
    },
    left: {
      one: 'Queda {n} cita por cobrar.',
      few: 'Quedan {n} citas por cobrar.',
      many: 'Quedan {n} citas por cobrar.',
      other: 'Quedan {n} citas por cobrar.',
    },
    all: 'Todas',
    filter: 'Especialista',
    queue: 'Cobrar una a una',
    step: 'Cita {n} de {total}',
    capped: 'Cargadas {n} de {total}. Las demás aparecerán cuando cierre las citas más recientes.',
  },
  it: {
    staff: {
      one: 'specialista',
      few: 'specialisti',
      many: 'specialisti',
      other: 'specialisti',
    },
    left: {
      one: 'Resta {n} appuntamento da incassare.',
      few: 'Restano {n} appuntamenti da incassare.',
      many: 'Restano {n} appuntamenti da incassare.',
      other: 'Restano {n} appuntamenti da incassare.',
    },
    all: 'Tutti',
    filter: 'Specialista',
    queue: 'Incassa uno alla volta',
    step: 'Appuntamento {n} di {total}',
    capped: 'Caricati {n} di {total}. Gli altri compariranno quando chiuderà quelli più recenti.',
  },
  pt: {
    staff: {
      one: 'especialista',
      few: 'especialistas',
      many: 'especialistas',
      other: 'especialistas',
    },
    left: {
      one: 'Falta cobrar {n} marcação.',
      few: 'Falta cobrar {n} marcações.',
      many: 'Falta cobrar {n} marcações.',
      other: 'Falta cobrar {n} marcações.',
    },
    all: 'Todas',
    filter: 'Especialista',
    queue: 'Cobrar uma a uma',
    step: 'Marcação {n} de {total}',
    capped: 'Carregadas {n} de {total}. As restantes aparecem quando fechar as mais recentes.',
  },
  lv: {
    staff: {
      one: 'speciālists',
      few: 'speciālisti',
      many: 'speciālisti',
      other: 'speciālisti',
    },
    left: {
      one: 'Vēl jānorēķinās par {n} vizīti.',
      few: 'Vēl jānorēķinās par {n} vizītēm.',
      many: 'Vēl jānorēķinās par {n} vizītēm.',
      other: 'Vēl jānorēķinās par {n} vizītēm.',
    },
    all: 'Visas',
    filter: 'Speciālists',
    queue: 'Norēķināties pēc kārtas',
    step: '{n}. vizīte no {total}',
    capped: 'Ielādēts: {n} no {total}. Pārējās parādīsies, kad pabeigsiet jaunākās vizītes.',
  },
  et: {
    staff: {
      one: 'spetsialist',
      few: 'spetsialisti',
      many: 'spetsialisti',
      other: 'spetsialisti',
    },
    left: {
      one: 'Arveldada on jäänud {n} visiit.',
      few: 'Arveldada on jäänud {n} visiiti.',
      many: 'Arveldada on jäänud {n} visiiti.',
      other: 'Arveldada on jäänud {n} visiiti.',
    },
    all: 'Kõik',
    filter: 'Spetsialist',
    queue: 'Arvelda järjest',
    step: 'Visiit {n} / {total}',
    capped: 'Laaditud {n} / {total}. Ülejäänud ilmuvad, kui sulgete uuemad visiidid.',
  },
  cs: {
    staff: {
      one: 'specialista',
      few: 'specialisté',
      many: 'specialisty',
      other: 'specialistů',
    },
    left: {
      one: 'K vyúčtování zbývá {n} návštěva.',
      few: 'K vyúčtování zbývají {n} návštěvy.',
      many: 'K vyúčtování zbývá {n} návštěvy.',
      other: 'K vyúčtování zbývá {n} návštěv.',
    },
    all: 'Všichni',
    filter: 'Specialista',
    queue: 'Vyúčtovat postupně',
    step: 'Návštěva {n} z {total}',
    capped: 'Načteno {n} z {total}. Ostatní se objeví, až uzavřete novější návštěvy.',
  },
  sk: {
    staff: {
      one: 'špecialista',
      few: 'špecialisti',
      many: 'špecialistov',
      other: 'špecialistov',
    },
    left: {
      one: 'Na vyúčtovanie zostáva {n} návšteva.',
      few: 'Na vyúčtovanie zostávajú {n} návštevy.',
      many: 'Na vyúčtovanie zostáva {n} návštev.',
      other: 'Na vyúčtovanie zostáva {n} návštev.',
    },
    all: 'Všetky',
    filter: 'Špecialista',
    queue: 'Vyúčtovať postupne',
    step: 'Návšteva {n} z {total}',
    capped: 'Načítané {n} z {total}. Ostatné sa zobrazia, keď uzavriete novšie návštevy.',
  },
  nl: {
    staff: {
      one: 'specialist',
      few: 'specialisten',
      many: 'specialisten',
      other: 'specialisten',
    },
    left: {
      one: 'Nog {n} afspraak af te rekenen.',
      few: 'Nog {n} afspraken af te rekenen.',
      many: 'Nog {n} afspraken af te rekenen.',
      other: 'Nog {n} afspraken af te rekenen.',
    },
    all: 'Alle',
    filter: 'Specialist',
    queue: 'Een voor een afrekenen',
    step: 'Afspraak {n} van {total}',
    capped: '{n} van {total} geladen. De rest verschijnt als je nieuwere afspraken afsluit.',
  },
  ro: {
    staff: {
      one: 'specialist',
      few: 'specialiști',
      many: 'de specialiști',
      other: 'de specialiști',
    },
    left: {
      one: 'Mai este {n} programare de încasat.',
      few: 'Mai sunt {n} programări de încasat.',
      many: 'Mai sunt {n} de programări de încasat.',
      other: 'Mai sunt {n} de programări de încasat.',
    },
    all: 'Toate',
    filter: 'Specialist',
    queue: 'Încasează pe rând',
    step: 'Programarea {n} din {total}',
    capped: 'Încărcate: {n} din {total}. Restul apar după ce închideți programările mai noi.',
  },
  bg: {
    staff: {
      one: 'специалист',
      few: 'специалисти',
      many: 'специалисти',
      other: 'специалисти',
    },
    left: {
      one: 'Остава {n} посещение за плащане.',
      few: 'Остават {n} посещения за плащане.',
      many: 'Остават {n} посещения за плащане.',
      other: 'Остават {n} посещения за плащане.',
    },
    all: 'Всички',
    filter: 'Специалист',
    queue: 'Приключване едно по едно',
    step: 'Посещение {n} от {total}',
    capped:
      'Заредени са {n} от {total}. Останалите ще се появят, когато приключите по-новите посещения.',
  },
  hr: {
    staff: {
      one: 'djelatnik',
      few: 'djelatnika',
      many: 'djelatnika',
      other: 'djelatnika',
    },
    left: {
      one: 'Za naplatu je preostao {n} termin.',
      few: 'Za naplatu su preostala {n} termina.',
      many: 'Za naplatu je preostalo {n} termina.',
      other: 'Za naplatu je preostalo {n} termina.',
    },
    all: 'Svi',
    filter: 'Djelatnik',
    queue: 'Naplati redom',
    step: 'Termin {n} od {total}',
    capped: 'Učitano {n} od {total}. Ostali će se pojaviti kad zaključite novije termine.',
  },
  sl: {
    staff: {
      one: 'izvajalec',
      few: 'izv.',
      many: 'izvajalcev',
      other: 'izvajalcev',
    },
    left: {
      one: 'Za obračun čaka še {n} termin.',
      few: 'Termini, ki čakajo na obračun: {n}',
      many: 'Za obračun čaka še {n} terminov.',
      other: 'Za obračun čaka še {n} terminov.',
    },
    all: 'Vsi',
    filter: 'Izvajalec',
    queue: 'Obračunaj po vrsti',
    step: 'Termin {n} od {total}',
    capped: 'Naloženo: {n} od {total}. Drugi se prikažejo, ko zaključite novejše termine.',
  },
  da: {
    staff: {
      one: 'behandler',
      few: 'behandlere',
      many: 'behandlere',
      other: 'behandlere',
    },
    left: {
      one: '{n} tid mangler at blive afregnet.',
      few: '{n} tider mangler at blive afregnet.',
      many: '{n} tider mangler at blive afregnet.',
      other: '{n} tider mangler at blive afregnet.',
    },
    all: 'Alle',
    filter: 'Behandler',
    queue: 'Afregn én ad gangen',
    step: 'Tid {n} af {total}',
    capped: '{n} af {total} er indlæst. Resten vises, når du har lukket de nyere tider.',
  },
  sv: {
    staff: {
      one: 'specialist',
      few: 'specialister',
      many: 'specialister',
      other: 'specialister',
    },
    left: {
      one: '{n} besök kvar att ta betalt för.',
      few: '{n} besök kvar att ta betalt för.',
      many: '{n} besök kvar att ta betalt för.',
      other: '{n} besök kvar att ta betalt för.',
    },
    all: 'Alla',
    filter: 'Specialist',
    queue: 'Ta betalt ett i taget',
    step: 'Besök {n} av {total}',
    capped: '{n} av {total} har laddats. Resten visas när du har avslutat de nyare besöken.',
  },
  fi: {
    staff: {
      one: 'tekijä',
      few: 'tekijää',
      many: 'tekijää',
      other: 'tekijää',
    },
    left: {
      one: 'Rahastettavana vielä {n} käynti.',
      few: 'Rahastettavana vielä {n} käyntiä.',
      many: 'Rahastettavana vielä {n} käyntiä.',
      other: 'Rahastettavana vielä {n} käyntiä.',
    },
    all: 'Kaikki',
    filter: 'Tekijä',
    queue: 'Rahasta yksi kerrallaan',
    step: 'Käynti {n} / {total}',
    capped: 'Ladattu {n} / {total}. Loput näkyvät, kun päätät uudemmat käynnit.',
  },
  el: {
    staff: {
      one: 'ειδικός',
      few: 'ειδικοί',
      many: 'ειδικοί',
      other: 'ειδικοί',
    },
    left: {
      one: 'Απομένει {n} ραντεβού για είσπραξη.',
      few: 'Απομένουν {n} ραντεβού για είσπραξη.',
      many: 'Απομένουν {n} ραντεβού για είσπραξη.',
      other: 'Απομένουν {n} ραντεβού για είσπραξη.',
    },
    all: 'Όλα',
    filter: 'Ειδικός',
    queue: 'Είσπραξη ένα προς ένα',
    step: 'Ραντεβού {n} από {total}',
    capped:
      'Φορτώθηκαν {n} από {total}. Τα υπόλοιπα θα εμφανιστούν όταν κλείσετε τα νεότερα ραντεβού.',
  },
  hu: {
    staff: {
      one: 'szakember',
      few: 'szakember',
      many: 'szakember',
      other: 'szakember',
    },
    left: {
      one: 'Még {n} időpont vár elszámolásra.',
      few: 'Még {n} időpont vár elszámolásra.',
      many: 'Még {n} időpont vár elszámolásra.',
      other: 'Még {n} időpont vár elszámolásra.',
    },
    all: 'Mind',
    filter: 'Szakember',
    queue: 'Elszámolás sorban',
    step: 'Időpont: {n} / {total}',
    capped: 'Betöltve: {n} / {total}. A többi akkor jelenik meg, ha lezárja az újabb időpontokat.',
  },
};

speakAmerican(openVisitsWords, {
  en: {
    left: {
      one: '{n} appointment left to check out.',
      few: '{n} appointments left to check out.',
      many: '{n} appointments left to check out.',
      other: '{n} appointments left to check out.',
    },
    step: 'Appointment {n} of {total}',
    capped: 'Loaded {n} of {total}. The rest will appear once you close newer appointments.',
  },
});
