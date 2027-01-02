import type { RatePlan, RateRule, TeamRatesData } from './rateStepsApi';
import { fill, type Dictionary } from './i18n';
import { pluralForm } from './plural';
import type { SalonReport, StaffCommissions } from './api';

/**
 * Task 375: "Prowizje" in the business app — what the owner types as a specialist's
 * commission and how a percent is shown. No React Native imports (tested with Vitest).
 */

/** "45,5" or "45.5" → 45.5; '' → null (no commission); anything else → undefined. */
export function parsePercent(text: string): number | null | undefined {
  const value = text.trim().replace(',', '.');
  if (value === '') return null;
  if (!/^\d{1,3}(\.\d)?$/.test(value)) return undefined;
  const percent = Number(value);
  return percent <= 100 ? percent : undefined;
}

const INTL_LOCALE = {
  pl: 'pl-PL',
  uk: 'uk-UA',
  ru: 'ru-RU',
  en: 'en-GB',
  lt: 'lt-LT',
  de: 'de-DE',
  fr: 'fr-FR',
  es: 'es-ES',
  it: 'it-IT',
  pt: 'pt-PT',
  lv: 'lv-LV',
  et: 'et-EE',
  cs: 'cs-CZ',
  sk: 'sk-SK',
  nl: 'nl-NL',
  ro: 'ro-RO',
  bg: 'bg-BG',
  hr: 'hr-HR',
  sl: 'sl-SI',
  da: 'da-DK',
  sv: 'sv-SE',
  fi: 'fi-FI',
  el: 'el-GR',
  hu: 'hu-HU',
} as const;

/** 45.5 → "45,5" (pl, uk, ru) / "45.5" (en): as the owner would type it. */
export function percentInput(
  percent: number | null | undefined,
  locale: keyof typeof INTL_LOCALE,
): string {
  if (percent == null) return '';
  return new Intl.NumberFormat(INTL_LOCALE[locale], {
    maximumFractionDigits: 1,
    useGrouping: false,
  }).format(percent);
}

/** 45.5 → "45,5%". */
export function percentText(
  percent: number | null | undefined,
  locale: keyof typeof INTL_LOCALE,
): string {
  return percent == null ? '—' : `${percentInput(percent, locale)}%`;
}

type Rates = Pick<
  StaffCommissions['staff'][number],
  'commissionPercent' | 'productCommissionPercent'
>;
export type RateDraft = Partial<Record<keyof Rates, string>>;
export const rateFields = ['commissionPercent', 'productCommissionPercent'] as const;

export function commissionChanges(stored: Rates, draft: RateDraft) {
  const change: Partial<Rates> = {};
  for (const field of rateFields) {
    if (draft[field] === undefined) continue;
    const value = parsePercent(draft[field]);
    if (value === undefined) return { invalid: field } as const;
    if (field === 'commissionPercent') {
      if (value !== stored[field]) change[field] = value;
    } else if ((value ?? 0) !== (stored[field] ?? 0)) {
      change[field] = value ?? 0;
    }
  }
  return { change } as const;
}

/** Steps are edited in the team card only: the older form never sends their first percent. */
export const formDraft = (person: Rates & { ratePlan?: RatePlan }, draft: RateDraft): RateDraft =>
  person.ratePlan ? { productCommissionPercent: draft.productCommissionPercent } : draft;

/** The API has already rounded each commission to whole grosze. Match tips by specialist. */
export function commissionSummary(staff: SalonReport['staff'], tips: SalonReport['tips']['staff']) {
  const tipsById = new Map<string, number>();
  for (const row of Array.isArray(tips) ? tips : []) {
    if (row?.id) tipsById.set(row.id, row.tipsGrosze);
  }
  const rows = [];
  let total = 0;
  let payout = 0;
  for (const person of Array.isArray(staff) ? staff : []) {
    if (!person?.id) continue;
    // A period spanning multiple rates can have a payout without a single percent.
    if (person.commissionPercent == null && person.commissionGrosze == null) continue;
    const commission = person.commissionGrosze ?? 0;
    const tipsGrosze = tipsById.get(person.id) ?? 0;
    total += commission;
    payout += commission + tipsGrosze;
    rows.push({
      id: person.id,
      displayName: person.displayName,
      percent: person.commissionPercent ?? null,
      commission,
      tips: tipsGrosze,
    });
  }
  return { rows, total, payout };
}

export function rateSummary(person: Rates, t: Dictionary, locale: keyof typeof INTL_LOCALE) {
  if (person.commissionPercent === null && !person.productCommissionPercent) return t.team.unset;
  return fill(t.team.rates, {
    services: serviceRateLabel(person, locale),
    products: percentText(person.productCommissionPercent ?? 0, locale),
  });
}

export type StepDraft = { from: string; percent: string };

export function parseSteps(rows: StepDraft[]) {
  const steps: RatePlan['steps'] = [];
  for (const [index, row] of rows.entries()) {
    const value = row.from.trim().replace(',', '.');
    const fromGrosze = Math.round(Number(value.replace(/\s/g, '')) * 100);
    if (
      !/^(?:\d{1,8}|\d{1,3}(?:[ \u00a0\u202f]\d{3}){1,2})(?:\.\d{1,2})?$/.test(value) ||
      fromGrosze > 2147483647 ||
      (index === 0 ? fromGrosze !== 0 : fromGrosze <= steps[index - 1]!.fromGrosze)
    )
      return { error: { index, field: 'from' } } as const;
    const percent = parsePercent(row.percent);
    if (percent == null) return { error: { index, field: 'percent' } } as const;
    if (index && percent <= steps[index - 1]!.percent)
      return { error: { index, field: 'higher' } } as const;
    steps.push({ fromGrosze, percent });
  }
  if (steps.length < 2) return { error: { index: 1, field: 'from' } } as const;
  return { steps };
}

// Show the live example at the last threshold, in integer hundredths.
export function stepExample({ steps, wholeMonth }: RatePlan) {
  const last = steps[steps.length - 1];
  if (!last) return undefined;
  const weighted = wholeMonth
    ? last.fromGrosze * Math.round(last.percent * 10)
    : steps
        .slice(1)
        .reduce(
          (sum, step, i) =>
            sum + (step.fromGrosze - steps[i]!.fromGrosze) * Math.round(steps[i]!.percent * 10),
          0,
        );
  return { amount: last.fromGrosze, pay: Math.round(weighted / 1000) };
}

export function serviceRateLabel(
  person: Pick<Rates, 'commissionPercent'> & Partial<Rates> & { ratePlan?: RatePlan },
  locale: keyof typeof INTL_LOCALE,
) {
  const steps = person.ratePlan?.steps;
  if (steps?.length)
    return (
      percentInput(steps[0]!.percent, locale) +
      '–' +
      percentText(steps[steps.length - 1]!.percent, locale)
    );
  return person.commissionPercent === null ? '—' : percentText(person.commissionPercent, locale);
}

type Person = TeamRatesData['staff'][number];

export function samePlan(a?: RatePlan, b?: RatePlan) {
  if (!a || !b) return a === b;
  return (
    a.wholeMonth === b.wholeMonth &&
    a.steps.length === b.steps.length &&
    a.steps.every((step, index) => {
      const other = b.steps[index]!;
      return step.percent === other.percent && step.fromGrosze === other.fromGrosze;
    })
  );
}

/** The rule a specialist has now, of services or of products. */
export function currentRule(person: Person, services: boolean): RateRule {
  if (!services) return { productCommissionPercent: person.productCommissionPercent ?? 0 };
  return person.ratePlan
    ? { ratePlan: person.ratePlan }
    : { commissionPercent: person.commissionPercent };
}

export function sameRule(a: RateRule, b: RateRule): boolean {
  if ('ratePlan' in a) return 'ratePlan' in b && samePlan(a.ratePlan, b.ratePlan);
  if ('commissionPercent' in a)
    return 'commissionPercent' in b && a.commissionPercent === b.commissionPercent;
  return (
    'productCommissionPercent' in b && a.productCommissionPercent === b.productCommissionPercent
  );
}

/** What the chosen specialists have and will have; `amount` writes a threshold with its currency. */
export function ruleNotes(
  people: Person[],
  rule: RateRule,
  locale: keyof typeof INTL_LOCALE,
  words: Record<'change' | 'unset' | 'same' | 'wholeShort' | 'excessShort' | 'from', string>,
  amount: (grosze: number) => string,
): string[] {
  const short = (value: RateRule) =>
    'productCommissionPercent' in value
      ? percentText(value.productCommissionPercent, locale)
      : serviceRateLabel({ commissionPercent: null, ...value }, locale);
  const full = (value: RateRule) => {
    if (!('ratePlan' in value)) return short(value);
    const { steps, wholeMonth } = value.ratePlan;
    const parts = steps.map(
      (step, i) =>
        (i ? words.from + ' ' + amount(step.fromGrosze) + ' ' : '') +
        percentText(step.percent, locale),
    );
    return parts.join(', ') + ' (' + (wholeMonth ? words.wholeShort : words.excessShort) + ')';
  };
  const changes: string[] = [];
  const unset: string[] = [];
  const same: string[] = [];
  for (const person of people) {
    const now = currentRule(person, !('productCommissionPercent' in rule));
    if (sameRule(now, rule)) same.push(person.displayName);
    else if ('commissionPercent' in now && now.commissionPercent === null)
      unset.push(person.displayName);
    else {
      // The same range can hide other thresholds or another way to count.
      const text = short(now) === short(rule) ? full : short;
      changes.push(
        fill(words.change, { name: person.displayName, before: text(now), after: text(rule) }),
      );
    }
  }
  if (unset.length) changes.push(fill(words.unset, { names: unset.join(', ') }));
  if (same.length) changes.push(fill(words.same, { names: same.join(', ') }));
  return changes;
}

/** `words` = the form after 1, 21, 31… and the form after every other number. */
export const forPeople = (words: string[], n: number, locale: keyof typeof INTL_LOCALE) =>
  fill(words[pluralForm(locale, n) === 'one' ? 0 : 1]!, { n: String(n) });
