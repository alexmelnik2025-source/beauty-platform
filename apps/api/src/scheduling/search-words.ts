import type { Specialty } from '../generated/prisma/client';

/** Letters with marks the search ignores, and what they become. */
export const MARKED = 'ąàáâãäåćçčďęèéêëěėğíìîïıįłńñňóòôõöøřśšşťúùûüůųūýźżžßёґ';
export const PLAIN = 'aaaaaaacccdeeeeeeegiiiiiilnnnoooooorssstuuuuuuuyzzzsег';

const plainOf = new Map([...MARKED].map((ch, at) => [ch, [...PLAIN][at]!]));

/** Task 180b: lower case without the marks, as the database compares it. */
export function plain(text: string): string {
  return [...text.normalize('NFC').toLowerCase()].map((ch) => plainOf.get(ch) ?? ch).join('');
}

type Trade = {
  /** Specialists who do this. None: only a service or a name tells it. */
  specialties: Specialty[];
  /**
   * Beginnings of words, without marks; `$` closes a whole word. Languages: pl, uk, ru, be, en,
   * es, fr, de, it, pt, lt, tr, sq.
   */
  words: string;
};

/**
 * What clients look for, in their own language. A salon writes its services in one language, so
 * "nail", "ногти" and "uñas" must all find "Manicure hybrydowy" (owner's request, 28.12.2026).
 */
const TRADES: Trade[] = [
  {
    specialties: ['barber'],
    words: `barber barbier barbear barba$ barbas$ barbe$ barbes$ berber broda$ brody$ brode$ beard
      bart$ bartpfl bartras mjekr sakal$ sakall shave shaving rasur rasier rasage afeitad golen
      барбер борода$ бороды$ бороди$ бороду$ барада$ барады$ брить голенн голінн meski$ meska$
      meskie$ meskich$ мужск чоловіч мужчын men$ mens$ men's$ herren hombre caballero homme$ hommes$
      uomo$ uomini$ homem$ homens$ masculin erkek meshkuj barzd vyrisk vyru$ vyrams$`,
  },
  {
    specialties: ['hairdresser', 'barber'],
    words: `wlos fryzj fryzu fryzury strzyz ostrzyz hair cut$ cuts$ trim$ coiff cheveu coupe$ haar$
      haare$ haarschn haarstud haarpfl friseu friseur frisor frisur schneiden peluquer pelo$ cabell
      corte$ cortes$ capell parrucch taglio$ cabel cabeleir kuafor sac$ saclar kesim$ kesimi$ floke
      parukier parukeri prerje berberhane kirpy kirpim plauk волос стриж стригу подстри постриг парикмах перукар причес
      зачіск цырул валас`,
  },
  {
    specialties: ['nails'],
    words: `paznok nail manic manik manuc pedic pedik hybryd unas$ unghi unha ongle onglerie nagel
      tirnak oje$ thonj nagai$ nagu$ nagus$ nagams$ маник манік педик педік педыкюр ногт ногот нігт пазног`,
  },
  {
    specialties: ['cosmetologist'],
    words: `kosmet cosmet kozmet estet esthet aesthet facial$ facials$ gesicht peeling oczyszcz
      beautici космет касмет эстет естет пилинг пілінг чистк`,
  },
  {
    specialties: ['brows_lashes'],
    words: `brwi$ brew$ rzes brow$ brows$ eyebrow lash lashes eyelash ceja pestan sourcil cil$ cils$
      augenbr wimper sopraccig ciglia$ sobrancel cilios$ kas$ kirpik vetull qerpik antak blakst бров брів брыв
      ресниц ресничк вії$ вій$ вейк`,
  },
  {
    specialties: ['makeup'],
    words: `makijaz makeup make-up make$ visag wizaz maquill maquiag maquilh schmink trucco$ makyaj
      makiaz grim$ макияж макіяж макіяжу визаж візаж`,
  },
  {
    specialties: ['massage'],
    words: `masaz massag masaj massaz массаж масаж`,
  },
  {
    specialties: [],
    words: `depil epil wosk waxing wax$ sugaring laser lazer haarentf enthaar ceretta agda$ cire$
      депил депіл дэпіл эпил епіл эпіл шугар шугарінг`,
  },
  {
    specialties: [],
    words: `koloryz farbow tonow refleks baleyage balejaz balay balaya color colour colorac haarfarb
      farben$ strahn meches$ mechas$ highlight tintur tinte$ boya$ boyama ngjyros dazym окраш окрас
      покрас мелир мелір фарбув фарбав тонир тонув балаяж`,
  },
  {
    specialties: [],
    words: `styliz styling ulozen upiec brushing peinado acconciatur penteado sukuos fohn fon$ укладк вкладк`,
  },
  {
    specialties: [],
    words: `tatu tattoo tatou tatuaj tatuagg tatuag tatow tatuir dovme тату`,
  },
];

const trades = TRADES.map((trade) => ({
  specialties: trade.specialties,
  stems: trade.words.split(/\s+/).map((word) => {
    const whole = word.endsWith('$');
    return { text: plain(whole ? word.slice(0, -1) : word), whole };
  }),
}));

/** "Hair salon near me": words around the trade that must not narrow the search. */
const AROUND = new Set(
  plain(`salon salony salons salone salao salloni studio studia shop house center centrum beauty
    near me nearby blisko obok mnie kolo cerca de mi pres moi in der nahe meiner vicino a perto mim
    yakin yakinimda и рядом со мной возле меня около поруч зі біля мене поблизу поряд салон салоны
    салони студия студія красоты краси piekności urody belleza beaute schonheit bellezza beleza
    guzellik bukurie`).split(/\s+/),
);

/** A client is still typing: "маникю", "barbe". Shorter beginnings would mean anything. */
const TYPED_FROM = 4;

export type SearchWord = {
  /** The word as typed: found anywhere in the name, city, street or services, as before. */
  text: string;
  /** Any of these beginnings of words in the name, a service or its category also fits… */
  stems: { text: string; whole: boolean }[];
  /** …and so does a specialist of this kind. */
  specialties: Specialty[];
};

function meaning(word: string): Omit<SearchWord, 'text'> {
  // The longest beginning wins: "Haarentfernung" is not a haircut.
  let longest = 0;
  let found: typeof trades = [];
  for (const trade of trades) {
    const length = Math.max(
      0,
      ...trade.stems
        .filter((s) => (s.whole ? word === s.text : word.startsWith(s.text)))
        .map((s) => s.text.length),
    );
    if (length === 0 || length < longest) continue;
    found = length === longest ? [...found, trade] : [trade];
    longest = length;
  }
  if (found.length === 0 && word.length >= TYPED_FROM)
    found = trades.filter((trade) => trade.stems.some((s) => s.text.startsWith(word)));
  return {
    stems: found.flatMap((trade) => trade.stems),
    specialties: [...new Set(found.flatMap((trade) => trade.specialties))],
  };
}

/** What the client typed, word by word; each one must fit. */
export function searchWords(q: string): SearchWord[] {
  const words = plain(q)
    .split(/[\s,]+/)
    .filter(Boolean)
    .slice(0, 8)
    .map((text) => ({ text, ...meaning(text) }));
  if (!words.some((word) => word.stems.length > 0)) return words;
  return words.filter((word) => word.stems.length > 0 || !AROUND.has(word.text));
}

/** The same for "салон красоты" alone: it names no trade, so every salon fits. */
export function anySalon(q: string): boolean {
  const words = plain(q)
    .split(/[\s,]+/)
    .filter(Boolean);
  return words.length > 0 && words.every((word) => word.length > 3 && AROUND.has(word));
}

/** Word edges written out: `\m` depends on the locale of the database. */
const EDGE = String.raw`[][:space:]0-9.,:;!?()&+*/|"'«»„”·–—-]`;

/** A PostgreSQL regular expression for the beginnings of words. The stems hold only letters. */
export function stemPattern(stems: SearchWord['stems']): string {
  const escaped = stems.map(
    (s) => s.text.replace(/[^\p{L}\p{N}]/gu, '.') + (s.whole ? `(${EDGE}|$)` : ''),
  );
  return `(^|${EDGE})(${escaped.join('|')})`;
}
