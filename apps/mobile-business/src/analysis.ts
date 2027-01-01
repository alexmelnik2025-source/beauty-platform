import { intlLocale } from './american';
import type { Locale, MyAnalysis } from './api';
import { amountDigits } from './day';
import { fill, type Dictionary } from './i18n';
import { moneyLocale } from './money';
import { pluralForm } from './plural';

type Words = Dictionary['analysis'];
type Earnings = MyAnalysis['current'];

/** Whose analysis it is: `own` speaks to the specialist, otherwise about them. */
export type AnalysisVoice = 'own' | 'person';

/** "6 480 zł", and with grosze when there are any: the parts then still add up to the sum. */
export function analysisAmount(grosze: number, currency: string, locale: Locale): string {
  return (
    new Intl.NumberFormat(moneyLocale(currency, intlLocale(locale)), {
      style: 'currency',
      currency,
      ...amountDigits(grosze),
    })
      .format(grosze / 100)
      // Polish Intl groups only from 10 000; a big sum reads easier as "6 480".
      .replace(/^(\d)(\d{3})(?=\D|$)/, '$1\u00a0$2')
  );
}

const monthWord = (list: string, date: string) => list.split(',')[Number(date.slice(5, 7)) - 1]!;
const capital = (word: string) => word.slice(0, 1).toUpperCase() + word.slice(1);

/** All the words and bar lengths of the screen, so that nothing but layout is left to it. */
export function analysisView(data: MyAnalysis, w: Words, locale: Locale, voice: AnalysisVoice) {
  const { current, previous, previousToDate: before } = data;
  const own = voice === 'own';
  const money = (grosze: number) => analysisAmount(grosze, data.currency, locale);
  // No percent and nothing else earned: a zero would read as "earned nothing".
  const total = (e: Earnings) =>
    e.servicesGrosze === null && e.totalGrosze === 0 ? null : money(e.totalGrosze);
  const longest = Math.max(current.totalGrosze, previous.totalGrosze, 1);
  const bar = (label: string, e: Earnings) => ({
    label: capital(fill(label, { month: monthWord(w.months.name, e.from) })),
    amount: total(e) ?? w.notSet,
    share: Math.max(0, e.totalGrosze) / longest,
  });

  function comparison() {
    if (current.totalGrosze === 0 && previous.totalGrosze === 0) {
      return current.servicesGrosze === null || previous.servicesGrosze === null ? null : w.empty;
    }
    if (!before?.to || !Number.isFinite(before.totalGrosze)) return null;
    // One of them without pay for services: the two sums do not mean the same.
    if ((current.servicesGrosze === null) !== (before.servicesGrosze === null)) return null;
    const difference = current.totalGrosze - before.totalGrosze;
    const date = monthDay(
      Number(before.to.slice(8)),
      monthWord(w.months.ofMonth, before.to),
      locale,
    );
    return fill(difference > 0 ? w.more : difference < 0 ? w.less : w.same, {
      amount: money(Math.abs(difference)),
      date,
    });
  }

  return {
    title: fill(own ? w.earned : w.earnedBy, {
      inMonth: monthWord(w.months.inMonth, current.from),
    }),
    total: total(current) ?? w.unknown,
    comparison: comparison(),
    note: current.servicesGrosze === null ? (own ? w.noRate : w.noRateBy) : null,
    bars: [bar(w.soFar, current), bar(w.whole, previous)],
    parts: [
      {
        label: w.services,
        amount: current.servicesGrosze === null ? w.notSet : money(current.servicesGrosze),
      },
      { label: w.tips, amount: money(current.tipsGrosze) },
      {
        label: w.products,
        amount: current.productsGrosze === null ? w.noShare : money(current.productsGrosze),
      },
    ],
  };
}

/** Languages that write a dot after the number of the day: "12. Januar". */
const DAY_WITH_DOT: readonly Locale[] = ['de', 'cs', 'sk', 'hr', 'sl', 'da', 'fi', 'et', 'lv'];

/** "12 stycznia", "12. Januar", "sausio 12 d.": the words of the month come from the dictionary. */
function monthDay(day: number, month: string, locale: Locale): string {
  if (intlLocale(locale) === 'en-US') return `${month} ${day}`;
  if (locale === 'lt') return `${month} ${day} d.`;
  if (locale === 'hu') return `${month} ${day}.`;
  return `${day}${DAY_WITH_DOT.includes(locale) ? '.' : ''} ${month}`;
}

/** "В среднем 74 из 100 клиентов снова приходят к вам в течение 3 месяцев". */
export function returningText(
  percent: number,
  months: number,
  w: Words,
  locale: Locale,
  voice: AnalysisVoice,
): string {
  // Bind the unit before filling in a percentage that could also end in 3 or 6.
  const template = w.share[pluralForm(locale, percent)].replace('{months} ', '{months}\u00a0');
  return fill(template, {
    n: String(percent),
    months: String(months),
    to: voice === 'own' ? w.toYou : w.toPerson,
  });
}

/** The server's limits, in hundredths of the salon's currency. */
export const GOAL_MIN = 100;
export const GOAL_MAX = 1_000_000_000;

/** "8000", "8 000", "8000,50" → hundredths; null when it is not a goal the server takes. */
export function parseGoal(text: string): number | null {
  const typed = text.replace(/[ \u00a0\u202f]/g, '');
  const parts = /^(\d{1,8})(?:[.,](\d{1,2}))?$/.exec(typed);
  if (!parts) return null;
  const value = Number(parts[1]) * 100 + Number((parts[2] ?? '').padEnd(2, '0'));
  return value >= GOAL_MIN && value <= GOAL_MAX ? value : null;
}

/** "Цель 8 000 zł · осталось 1 520 zł" against the sum the card shows; null without a goal. */
export function goalView(data: MyAnalysis, w: Words, locale: Locale) {
  const goal = data.goal?.amountGrosze;
  if (goal == null || !Number.isSafeInteger(goal) || goal < GOAL_MIN || goal > GOAL_MAX)
    return null;
  const earned = data.current.totalGrosze;
  if (!Number.isSafeInteger(earned)) return null;
  const amount = analysisAmount(goal, data.currency, locale);
  const left = analysisAmount(goal - earned, data.currency, locale);
  return {
    text: earned >= goal ? fill(w.goal.done, { amount }) : fill(w.goal.left, { amount, left }),
    share: Math.min(1, Math.max(0, earned) / goal),
  };
}
