import type { Skill, Specialty } from '../generated/prisma/client';

/** Letters with marks the search ignores, and what they become. */
export const MARKED =
  'ąàáâãäåćçčďęèéêëěėğíìîïıįłńñňóòôõöøřśšşťúùûüůųūýźżžßёґāăæđēģīķļľĺņőōœŕșțţűάέήίόύώϊϋΐΰς';
export const PLAIN =
  'aaaaaaacccdeeeeeeegiiiiiilnnnoooooorssstuuuuuuuyzzzsегaaadegiklllnooorsttuαεηιουωιυιυσ';

const plainOf = new Map([...MARKED].map((ch, at) => [ch, [...PLAIN][at]!]));

/** Task 180b: lower case without the marks, as the database compares it. */
export function plain(text: string): string {
  return [...text.normalize('NFC').toLowerCase()].map((ch) => plainOf.get(ch) ?? ch).join('');
}

type Stem = { text: string; whole: boolean };

type Trade = {
  /** Specialists who do this. None: only a service or a name tells it. */
  specialties: Specialty[];
  /**
   * Beginnings of words, without marks; `$` closes a whole word. Languages: pl, uk, ru, be, en,
   * es, fr, de, it, pt, lt, tr, sq, nl, da, sv, fi, et, lv, cs, sk, sl, hr, ro, hu, bg, el.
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
    words: `mezczyz мужчин gents$ barber barbier barbear barba$ barbas$ barbe$ barbes$ berber broda$ brody$ brode$ beard
      bart$ bartpfl bartras mjekr sakal$ sakall shave shaving rasur rasier rasage afeitad golen
      барбер борода$ бороды$ бороди$ бороду$ барада$ барады$ брить голенн голінн meski$ meska$
      meskie$ meskich$ мужск чоловіч мужчын men$ mens$ men's$ herren hombre caballero homme$ hommes$
      uomo$ uomini$ homem$ homens$ masculin erkek meshkuj barzd vyrisk vyru$ vyrams$ baard$ baarden$ baardtr scheren$ heren$ skaeg skag$ skagg herre$ herrer$ rakning habe$ habeme meeste$ parta$ parran parturi miesten$
 barda$ bardas$ barddz skusan viriesu$ vousy$ vousu$ holic$ holici$ holicstv holen pansk brada$ brade$ bradu$ brivec$ brivn britje$ moski$ mosko$ brijac brijan muski$ musko$
 barbati$ barbat$ borbely szakall borotval ferfi бръсн брада$ брадата$ мъжк μπαρμπερ κουρε γενια$ γενειαδ μουσι$ ξυρισμ ανδρικ`,
  },
  {
    specialties: ['hairdresser', 'barber'],
    words: `wlos fryzj fryzu fryzury strzyz ostrzyz hair cut$ cuts$ trim$ coiff cheveu coupe$ haar$
      haare$ haarschn haarstud haarpfl friseu friseur frisor frisur schneiden peluquer pelo$ cabell
      corte$ cortes$ capell parrucch taglio$ cabel cabeleir kuafor sac$ saclar kesim$ kesimi$ floke
      parukier parukeri prerje berberhane kirpy kirpim plauk волос стриж стригу подстри постриг парикмах перукар причес
      зачіск цырул валас kapper kapsalon kapster knippen$ knipbeurt haren$ har$ harklip klipning klippning$ klippa$ hius kampaam juuks frizier matu$ mati$ matiem$
 kadern vlas strih friz lase$ lasje$ strizenj kosa$ kose$ sisanj coafor coafur coafat tuns$ tunsoare tunsori haj$ hajvag fodrasz фризьор фризьорск коса$ косата$ κομμωτ μαλλι κουρεμ`,
  },
  {
    specialties: ['nails'],
    words: `paznok nail manic manik manuc pedic pedik hybryd unas$ unghi unha ongle onglerie nagel
      tirnak oje$ thonj nagai$ nagu$ nagus$ nagams$ маник манік педик педік педыкюр ногт ногот нігт пазног negle naglar$ kyns kynne kuune kuunt nagi$ neht necht noht nokti$ noktiju$ noktima$ korom$ kormok$ mukorom нокт νυχι μανικιουρ πεντικιουρ`,
  },
  {
    specialties: ['cosmetologist'],
    words: `kosmet cosmet kozmet estet esthet aesthet facial$ facials$ gesicht peeling oczyszcz
      beautici космет касмет эстет естет пилинг пілінг чистк gezicht huidverz hudvard hudplej ansikt ansigt kauneushoi kasvohoi naohool sejas$ pleti$ pletov obraza$ lica$ arckezel arctiszt козмет αισθητικ κοσμετ προσωπου$`,
  },
  {
    specialties: ['brows_lashes'],
    words: `brwi$ brew$ rzes brow$ brows$ eyebrow lash lashes eyelash ceja pestan sourcil cil$ cils$
      augenbr wimper sopraccig ciglia$ sobrancel cilios$ kas$ kirpik vetull qerpik antak blakst бров брів брыв
      ресниц ресничк вії$ вій$ вейк wenkbrauw bryn$ ojenbryn vipper$ ojenvip ogonbryn ogonfrans fransar$ kulmat$ kulmien$ ripset$ ripsien$ kulmud$ kulmude$ ripsm uzac skropst oboci$ rasy$ riasy$ mihaln obrv trepaln trepavic
 spranc gene$ genelor$ szemold szempill вежд мигл φρυδ βλεφαρ`,
  },
  {
    specialties: ['makeup'],
    words: `makijaz makeup make-up make$ visag wizaz maquill maquiag maquilh schmink trucco$ makyaj
      makiaz grim$ grims$ grima$ макияж макіяж макіяжу визаж візаж meikk ehost meik$ jumest licenj liceni machiaj smink грим$ гримьор μακιγιαζ`,
  },
  {
    specialties: ['massage'],
    words: `masaz massag masaj massaz массаж масаж hieron massaaz massz μασαζ`,
  },
  {
    specialties: [],
    words: `depil epil епил wosk waxing wax$ sugaring laser lazer haarentf enthaar ceretta agda$ cire$
      депил депіл дэпіл эпил епіл эпіл шугар шугарінг onthar harsen$ waxen$ harfjern vaxning harborttag karvanpoi vahau karvaee vaksac vosk szortelen gyant коламаск αποτριχωσ χαλαουα$`,
  },
  {
    specialties: [],
    words: `koloryz farbow tonow refleks baleyage balejaz balay balaya color colour colorac haarfarb
      farben$ strahn meches$ mechas$ highlight tintur tinte$ boya$ boyama ngjyros dazym окраш окрас
      покрас мелир мелір фарбув фарбав тонир тонув балаяж verven$ haarverf kleuren$ kleuring harfarv farvning striber$ hárfärg fargning slingor$ varjays hiusvar juuksevar krasos barven melir bojanj pramen$ pramenov barvanj vops suvit hajfest festes$
 боядис кичури$ βαφη$ βαφες$ ανταυγ`,
  },
  {
    specialties: [],
    words: `styliz styling ulozen upiec brushing peinado acconciatur penteado sukuos fohn fon$ укладк вкладк hajformaz foukan feniranj fenir χτενισμ`,
  },
  {
    specialties: [],
    words: `tatu tattoo tatou tatuaj tatuagg tatuag tatow tatuir dovme тату tetov tatov tatoe τατουαζ`,
  },
];

const stemsOf = (words: string): Stem[] =>
  words
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const whole = word.endsWith('$');
      return { text: plain(whole ? word.slice(0, -1) : word), whole };
    });

const trades = TRADES.map((trade) => ({
  specialties: trade.specialties,
  stems: stemsOf(trade.words),
}));

/** A word that begins with one of them. */
const begins = (stems: Stem[], word: string) =>
  stems.some((s) => (s.whole ? word === s.text : word.startsWith(s.text)));

/**
 * Owner 02.01.2027: a trade finds the salon, but the price and the free time are of one service.
 * "Beard" must not show a haircut, nor "haircut" a cheaper styling: words that name one service of
 * a trade look only for that service.
 */
const CUT =
  stemsOf(`strzyz ostrzyz haircut cut$ cuts$ trim$ coupe$ coupes$ haarschn schneiden corte$
  cortes$ taglio$ kesim$ kesimi$ prerje kirpim стриж стриг подстри постриг стрыж knip harklip klipning
  klippning$ klippa$ leikkau hiustenleikk juukseloik griezum strih strizenj sisanj tuns$ tunsoare
  tunsori hajvag κουρεμ`);
const BEARD =
  stemsOf(`broda$ brody$ brode$ beard barba$ barbas$ barbe$ barbes$ bart$ bartpfl bartras
  mjekr sakal$ sakall shave shaving rasur rasier rasage afeitad golen борода$ бороды$ бороди$ бороду$
  барада$ барады$ брить голенн голінн barzd baard$ baarden$ baardtr scheren$ skaeg skag$ skagg rakning
  habe$ habeme parta$ parran barda$ bardas$ barddz skusan vousy$ vousu$ holen brada$ brade$ bradu$ brivn
  britje$ brijan barbati$ barbat$ szakall borotval бръсн брада$ брадата$ γενια$ γενειαδ μουσι$ ξυρισμ`);
const MEN =
  stemsOf(`meski$ meska$ meskie$ meskich$ mezczyz мужск мужчин чоловіч мужчын men$ mens$ men's$
  gents$ herren hombre caballero homme$ hommes$ uomo$ uomini$ homem$ homens$ masculin erkek meshkuj
  vyrisk vyru$ vyrams$ heren$ herre$ herrer$ meeste$ miesten$ viriesu$ pansk moski$ mosko$ muski$ musko$
  ferfi мъжк ανδρικ`);
const WOMEN =
  stemsOf(`damsk kobie women ladies lady$ женск жінок$ жіноч жаноч damen$ dames$ femme mujer
  donna$ donne$ mulher kadin femra moter$ moterisk moteru$ moterims$ sieviesu$ naiste$ naisten$ dame$
  damer$ zensk zene$ femei$ noi$ дамск γυναικ`);
const KIDS =
  stemsOf(`dziec child kids$ kid$ детск ребен дитяч дитин дзіцяч kind$ kinder enfant nino$
  ninos$ infantil bambin crianca cocuk femij vaik$ vaiku$ vaikams$ bernu$ berniem$ laste$ lapset$ lasten$
  lapsi$ detsk deti$ djec otrok copii$ copil$ gyerek дете$ деца$ παιδ born$ borne barn$ barnklipp`);

/** What clients call the skills a salon marks (owner 02.01.2027), in every language of the search. */
const SKILL_WORDS: { skill: Skill; stems: Stem[] }[] = [
  {
    skill: 'curly_hair',
    stems:
      stemsOf(`krecon krecac lok$ loki$ lokow$ loczk кучер кудр кучар кудзер локон вьющ виющ curl
      kivircik bukle$ kacurr garban lock$ locken$ lockig gelockt krause$ boucl frise$ frises$ rizad rizo$
      rizos$ ricci$ riccio$ riccia$ ricciol cachead cacho$ cachos$ encaracol cirtain sprogain lokkis lokkid
      kudrn kucer kadere$ krul cret$ creti$ creata$ crete$ carliont къдрав къдриц kovrc kodr krol$ krolle
      krollet lockar$ kihar σγουρ κατσαρ μπουκλ gondor`),
  },
  {
    skill: 'long_hair',
    stems:
      stemsOf(`dlugie$ dlugich$ dlugi$ длинн довге$ довгих$ довг доуг long$ longs$ uzun lang$ lange$
      langes$ largo$ largos$ lungo$ lunghi$ longo$ longos$ gjate$ ilgi$ ilgu$ ilgiems$ gari$ gariem$ pitkat$
      pitkien$ pikad$ pikkade$ dlouh dlhe$ dlhych$ lung$ дълг duga$ dugu$ dolgi$ dolge$ langt$ langa$
      langhar hossz μακρι`),
  },
  {
    skill: 'fade',
    stems: stemsOf(`fade$ fades$ fading skinfade фейд скінфейд скинфейд degrade$ degradado$ sfumat
      cieniowan`),
  },
  { skill: 'kids', stems: KIDS },
  {
    skill: 'blonde',
    stems:
      stemsOf(`blond блонд rubio$ rubia$ biond loiro$ loira$ loiros$ sarisin szoke$ ξανθ vaalea$
      svetl$`),
  },
  {
    skill: 'grey_coverage',
    stems:
      stemsOf(`siwe$ siwych$ siwizn siwy$ седин седых$ седые$ сивин сиве$ сивого$ grey$ gray$ greys$
      graue$ grauhaar canas$ cana$ grijs grijze$ harmaa zili$ zilu$ zilus$ zilai$ sirm sediv carunt osz$
      oszul sijed sive$ sivih$ побел γκριζ`),
  },
  { skill: 'nail_art', stems: stemsOf(`nailart zdobien`) },
  {
    skill: 'sensitive_skin',
    stems:
      stemsOf(`wrazliw чувствит чутлив адчувальн sensitiv sensib empfindlich hassas ndjesh jautri
      gevoelig herkka$ herkalle$ tundlik citliv osjetljiv obcutljiv folsom erzekeny ευαισθητ`),
  },
];

const trade = (specialty: Specialty): Stem[] =>
  TRADES.filter((t) => t.specialties.includes(specialty)).flatMap((t) => stemsOf(t.words));

const ABOUT: Record<Skill, Stem[]> = {
  curly_hair: CUT,
  long_hair: CUT,
  fade: CUT,
  kids: CUT,
  beard_styling: BEARD,
  blonde: stemsOf(TRADES.find((t) => t.words.startsWith('koloryz'))!.words),
  grey_coverage: stemsOf(TRADES.find((t) => t.words.startsWith('koloryz'))!.words),
  nail_art: trade('nails'),
  sensitive_skin: trade('cosmetologist'),
};

/** Little words between the ones that matter: "a haircut for curly hair in Warsaw". */
const LINKS = new Set(
  plain(`for with and in at to the do dla na z ze w we i lub u od для и і й та с со у в во на з із зі да
    de du des pour et au para y e con per il la le di da dos mit und fur im voor en met og til och med att
    ja ir un su par si cu pentru за και για με a s k pre pro za`).split(/\s+/),
);

/** "Hair salon near me": words around the trade that must not narrow the search. */
const AROUND = new Set(
  plain(`salon salony salons salone salao salloni studio studia shop house center centrum beauty
    near me nearby blisko obok mnie kolo cerca de mi pres moi in der nahe meiner vicino a perto mim
    yakin yakinimda и рядом со мной возле меня около поруч зі біля мене поблизу поряд салон салоны
    салони студия студія красоты краси piekności urody belleza beaute schonheit bellezza beleza
    guzellik bukurie kozel blizko blizu v blizine poblizu lahella lahedal tuvuma tuvumā i narheden naerheden in de buurt langa mine in apropiere kozelben близо до мен в близост κοντα μου
 szalon salong salongi saloon szepseg szepsegszalon schoonheid schoonheidssalon skonhed skonhedssalon skonhet skonhetssalong kauneus kauneussalonki ilu ilusalong skaistumkopsanas skaistuma krasy lepotni ljepote frumusete красота σαλονι στουντιο ομορφιας`).split(
    /\s+/,
  ),
);

/** A client is still typing: "маникю", "barbe". Shorter beginnings would mean anything. */
const TYPED_FROM = 4;

export type SearchWord = {
  /** The word as typed: found anywhere in the name, city, street or services, as before. */
  text: string;
  /** Any of these beginnings of words in the name, a service or its category also fits… */
  stems: Stem[];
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

/** One word of a search for a specialist with one service (owner 02.01.2027). */
export type OfferWord = {
  /** As typed, without marks: found in the salon's name, city and street, in the service's name… */
  text: string;
  /** …or the name of the service has one of these. Empty: the word names no service we know. */
  stems: Stem[];
  /** A specialist of this kind does it, unless the service is plainly another one (`others`). */
  specialties: Specialty[];
  /** Beginnings that say that a service is NOT what the word means. */
  others: Stem[];
  /** The salon marked it on the specialist, or the service's own name says it. */
  skill: Skill | null;
  /** The services the skill is about: a master of curly hair is shown with a haircut, not a beard. */
  about: Stem[];
};

const all = trades.flatMap((trade) => trade.stems);

/** The names of services the word does not stand for: those of the other trades. */
function otherThan(specialties: Specialty[], kept: Stem[]): Stem[] {
  const own = new Set(kept.map((s) => s.text));
  for (const trade of trades) {
    const does = specialties.length > 0 && specialties.every((s) => trade.specialties.includes(s));
    if (does) for (const stem of trade.stems) own.add(stem.text);
  }
  return all.filter((s) => !own.has(s.text));
}

function skillOf(word: string): Skill | null {
  const known = SKILL_WORDS.find(({ stems }) => begins(stems, word));
  if (known) return known.skill;
  if (word.length < TYPED_FROM || trades.some((trade) => begins(trade.stems, word))) return null;
  // Still typing: "kręc", "кудр".
  return SKILL_WORDS.find(({ stems }) => stems.some((s) => s.text.startsWith(word)))?.skill ?? null;
}

const offerWord = (text: string): OfferWord => {
  const skill = skillOf(text);
  if (skill) {
    const { stems } = SKILL_WORDS.find((s) => s.skill === skill)!;
    return { text, stems, specialties: [], others: [], skill, about: ABOUT[skill] };
  }
  const named = (stems: Stem[], specialties: Specialty[], others: Stem[]) => ({
    text,
    stems,
    specialties,
    others: [...otherThan(specialties, stems), ...others],
    skill: null,
    about: [],
  });
  if (begins(MEN, text)) return named(MEN, ['barber'], [...WOMEN, ...KIDS]);
  if (begins(WOMEN, text)) return named(WOMEN, ['hairdresser'], [...MEN, ...KIDS]);
  if (begins(BEARD, text)) return named(BEARD, ['barber'], CUT);
  if (begins(CUT, text)) return named(CUT, ['hairdresser', 'barber'], BEARD);
  const trade = meaning(text);
  if (trade.stems.length === 0) return { text, ...trade, others: [], skill: null, about: [] };
  return named(trade.stems, trade.specialties, []);
};

/** The words of a search for one specialist with one service; each one must fit. */
export function offerWords(q: string): OfferWord[] {
  const typed = plain(q)
    .replace(/nail[ -]art(?![a-z])/g, 'nailart')
    .split(/[\s,]+/)
    .filter(Boolean);
  const main = typed.filter((word) => !LINKS.has(word));
  const words = (main.length > 0 ? main : typed).slice(0, 8).map(offerWord);
  if (!words.some((word) => word.stems.length > 0)) return words;
  return words.filter((word) => word.stems.length > 0 || !AROUND.has(word.text));
}

/** The same for skills chosen from the list with no words at all. */
export const skillWords = (skills: Skill[]): OfferWord[] =>
  skills.map((skill) => ({
    text: skill,
    stems: SKILL_WORDS.find((s) => s.skill === skill)?.stems ?? BEARD,
    specialties: [],
    others: [],
    skill,
    about: ABOUT[skill],
  }));

/** The name of the service says the skill itself: "Strzyżenie kręconych włosów". */
export const saysSkill = (name: string, skill: Skill): boolean =>
  plain(name)
    .split(/[^\p{L}\p{N}]+/u)
    .some((word) => begins(SKILL_WORDS.find((s) => s.skill === skill)?.stems ?? BEARD, word));

/** The same search without the skills it names: "strzyżenie męskie kręcone" → "strzyżenie męskie". */
export const withoutSkills = (q: string): string =>
  q
    .split(/[\s,]+/)
    .filter((word) => word && !offerWords(word).some((w) => w.skill))
    .join(' ');

/** The trades in the order of TRADES, as the sums of empty searches call them. */
const TOPICS = [
  'barber',
  'hairdresser',
  'nails',
  'cosmetologist',
  'brows_lashes',
  'makeup',
  'massage',
  'depilation',
  'colouring',
  'styling',
  'tattoo',
] as const;

/**
 * N99: what was searched for, as one name from a closed list. Words nobody knows are only
 * "other": a name, a phone or an address typed into the field is never kept.
 */
export function searchTopic(asked: {
  q?: string;
  specialty?: Specialty;
  skills?: Skill[];
}): string {
  const words = asked.q
    ? plain(asked.q)
        .split(/[\s,]+/)
        .filter((word) => word && !LINKS.has(word))
    : [];
  const skill = asked.skills?.[0] ?? words.map(skillOf).find((found) => found !== null);
  if (skill) return skill;
  if (words.some((word) => begins(BEARD, word))) return 'beard';
  if (words.some((word) => begins(CUT, word))) return 'haircut';
  for (const word of words) {
    const at = trades.findIndex((trade) => begins(trade.stems, word));
    if (at >= 0) return TOPICS[at]!;
  }
  if (asked.specialty) return asked.specialty;
  return words.length === 0 || anySalon(words.join(' ')) ? 'any' : 'other';
}
