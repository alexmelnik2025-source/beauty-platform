import { lookWords } from '../src/locales/lookWords';
import { describe, expect, it, vi } from 'vitest';
import {
  analysisAmount,
  analysisView,
  goalView,
  parseGoal,
  returningText,
  type AnalysisVoice,
} from '../src/analysis';
import type { Locale, MyAnalysis } from '../src/api';
import { businessMenuAccess, businessMenuSections } from '../src/businessMenu';
import { DICTIONARIES, LOCALES } from '../src/i18n';

vi.mock('react-native', () => vi.importActual('react-native-web'));

type Earnings = MyAnalysis['current'];
const earned = (
  from: string,
  to: string,
  servicesGrosze: number | null,
  tipsGrosze = 0,
  productsGrosze: number | null = 0,
): Earnings => ({
  from,
  to,
  servicesGrosze,
  tipsGrosze,
  productsGrosze,
  totalGrosze: (servicesGrosze ?? 0) + tipsGrosze + (productsGrosze ?? 0),
});
const december = earned('2026-12-01', '2026-12-27', 576_000, 54_000, 18_000);
const data: MyAnalysis = {
  today: '2026-12-27',
  currency: 'PLN',
  staffName: 'Anna',
  own: true,
  goal: { amountGrosze: null, version: 0 },
  current: december,
  previousToDate: earned('2026-11-01', '2026-11-27', 605_000),
  previous: earned('2026-11-01', '2026-11-30', 712_000),
  returning: [],
};
const plain = (text: string | null) => text?.replace(/[\u00a0\u202f]/g, ' ') ?? null;
const view = (change: Partial<MyAnalysis> = {}, locale: Locale = 'ru', voice?: AnalysisVoice) =>
  analysisView({ ...data, ...change }, DICTIONARIES[locale].analysis, locale, voice ?? 'own');

describe('«Мой анализ»: earnings', () => {
  it('reads like the approved picture', () => {
    const shown = view();
    expect(shown.title).toBe('Вы заработали в декабре');
    expect(plain(shown.total)).toBe('6 480 zł');
    expect(plain(shown.comparison)).toBe('на 430 zł больше, чем к 27 ноября');
    expect(shown.bars.map((b) => [b.label, plain(b.amount)])).toEqual([
      ['Декабрь, до сегодня', '6 480 zł'],
      ['Ноябрь, весь месяц', '7 120 zł'],
    ]);
    expect(shown.bars.map((b) => b.share)).toEqual([6480 / 7120, 1]);
    expect(shown.parts.map((p) => [p.label, plain(p.amount)])).toEqual([
      ['За услуги', '5 760 zł'],
      ['Чаевые', '540 zł'],
      ['За товары', '180 zł'],
    ]);
  });

  it.each([
    ['pl', 'Twój zarobek w grudniu', 'o 430 zł więcej niż do 27 listopada', 'Grudzień, do dziś'],
    ['en', 'You earned in December', '430 zł more than by 27 November', 'December, up to today'],
    ['uk', 'Ви заробили у грудні', 'на 430 zł більше, ніж до 27 листопада', 'Грудень, до сьогодні'],
  ] as const)('uses the right month forms (%s)', (locale, title, comparison, bar) => {
    const shown = view({}, locale);
    expect([shown.title, plain(shown.comparison), shown.bars[0]!.label]).toEqual([
      title,
      comparison,
      bar,
    ]);
  });

  it('says less, the same, and the last day of a shorter month', () => {
    const before = (servicesGrosze: number) => ({
      current: earned('2026-12-01', '2026-12-31', 100_000),
      previousToDate: earned('2026-11-01', '2026-11-30', servicesGrosze),
      previous: earned('2026-11-01', '2026-11-30', servicesGrosze),
    });
    expect(plain(view(before(120_050)).comparison)).toBe('на 200,50 zł меньше, чем к 30 ноября');
    expect(view(before(100_000)).comparison).toBe('столько же, сколько к 30 ноября');
  });

  it('keeps real zeros and draws no bars for them', () => {
    const shown = view({
      current: earned('2026-12-01', '2026-12-27', 0),
      previousToDate: earned('2026-11-01', '2026-11-27', 0),
      previous: earned('2026-11-01', '2026-11-30', 0),
    });
    expect(plain(shown.total)).toBe('0 zł');
    expect(shown.bars.map((b) => b.share)).toEqual([0, 0]);
    expect(shown.comparison).toBe('В этом и прошлом месяце ещё ничего не начислено.');
  });

  it('never shows 0 for a percent that is not set', () => {
    const unset = view({
      current: earned('2026-12-01', '2026-12-27', null, 0, null),
      previousToDate: earned('2026-11-01', '2026-11-27', null, 0, null),
      previous: earned('2026-11-01', '2026-11-30', null, 0, null),
    });
    expect(unset.total).toBe('Пока не посчитано');
    expect(unset.comparison).toBeNull();
    expect(unset.note).toContain('не задан ваш процент');
    expect(unset.bars.map((b) => b.amount)).toEqual(['процент не задан', 'процент не задан']);
    expect(unset.parts.map((p) => plain(p.amount))).toEqual([
      'процент не задан',
      '0 zł',
      'без процента',
    ]);
    // Set since this month: sums with and without pay for services are not compared.
    expect(
      view({ previousToDate: earned('2026-11-01', '2026-11-27', null, 500) }).comparison,
    ).toBeNull();
  });

  it('speaks about the person to the owner', () => {
    expect(view({}, 'ru', 'person').title).toBe('Заработок в декабре');
    for (const locale of LOCALES) {
      const w = DICTIONARIES[locale].analysis;
      expect(returningText(74, 3, w, locale, 'person')).toContain(w.toPerson);
      expect(returningText(74, 3, w, locale, 'person')).not.toContain(` ${w.toYou} `);
    }
  });

  it('shows grosze only when there are any', () => {
    expect(plain(analysisAmount(648_000, 'PLN', 'ru'))).toBe('6 480 zł');
    expect(plain(analysisAmount(648_050, 'PLN', 'ru'))).toBe('6 480,50 zł');
    expect(plain(analysisAmount(1_234_500, 'PLN', 'pl'))).toBe('12 345 zł');
    expect(plain(analysisAmount(99_900, 'PLN', 'en'))).toBe('999 zł');
  });

  it('has twelve months in every form and language', () => {
    for (const locale of LOCALES)
      for (const list of Object.values(DICTIONARIES[locale].analysis.months))
        expect(list.split(',').filter(Boolean)).toHaveLength(12);
  });
});

describe('«Клиенты возвращаются»', () => {
  it.each([
    ['ru', 74, 'В среднем 74 из 100 клиентов снова приходят к вам в течение 3 месяцев'],
    ['ru', 71, 'В среднем 71 из 100 клиентов снова приходит к вам в течение 3 месяцев'],
    ['pl', 74, 'Średnio 74 na 100 klientów wracają do Ciebie w ciągu 3 miesięcy'],
    ['pl', 75, 'Średnio 75 na 100 klientów wraca do Ciebie w ciągu 3 miesięcy'],
    ['uk', 81, 'У середньому 81 зі 100 клієнтів знову приходить до вас протягом 3 місяців'],
    ['en', 1, 'On average 1 in 100 clients comes back to you within 3 months'],
  ] as const)('agrees with the number (%s, %i)', (locale, n, text) => {
    expect(plain(returningText(n, 3, DICTIONARIES[locale].analysis, locale, 'own'))).toBe(text);
  });
});

describe('«Цель на месяц»', () => {
  const goal = (amountGrosze: number | null, totalGrosze = 648_000) => {
    const shown = goalView(
      {
        ...data,
        goal: { amountGrosze, version: 1 },
        current: { ...december, totalGrosze },
      },
      DICTIONARIES.ru.analysis,
      'ru',
    );
    return shown && { ...shown, text: plain(shown.text) };
  };
  it('counts what is left from the sum on the card', () => {
    expect(goal(800_000)).toEqual({ text: 'Цель 8 000 zł · осталось 1 520 zł', share: 0.81 });
    expect(goal(800_000, 0)).toEqual({ text: 'Цель 8 000 zł · осталось 8 000 zł', share: 0 });
    expect(goal(null)).toBeNull();
  });
  it('is reached at the very sum and stays full above it', () => {
    expect(goal(648_000)).toEqual({ text: 'Цель выполнена · 6 480 zł', share: 1 });
    expect(goal(500_000)?.share).toBe(1);
  });
  it('takes the amounts the server takes', () => {
    expect(['8000', '8 000', ' 8\u00a0000 ', '8000,50', '1', '10000000'].map(parseGoal)).toEqual([
      800_000, 800_000, 800_000, 800_050, 100, 1_000_000_000,
    ]);
    for (const text of ['', '0', '0,99', '-5', 'abc', '8000,555', '10000000,01', '99999999'])
      expect(parseGoal(text)).toBeNull();
  });
});

describe('the menu row', () => {
  const ids = (role: 'owner' | 'manager' | 'staff', grants = {}, hasProfile = true) =>
    businessMenuSections(
      DICTIONARIES.ru,
      businessMenuAccess(role, grants),
      hasProfile,
      lookWords.ru,
    )[0]!.map((row) => row.id);
  it('follows the owner’s switch, right below «Мой график»', () => {
    expect(ids('staff')).toEqual(['schedule']);
    // The reports of the same right stand in «Работа» too, after it.
    expect(ids('staff', { viewOwnEarnings: true })).toEqual(['schedule', 'analysis', 'reports']);
    expect(ids('staff', { viewOwnEarnings: false })).toEqual(['schedule']);
    expect(ids('staff', { viewOwnEarnings: true }, false)).toEqual(['reports']);
  });
  it('is not added for owners and managers', () => {
    expect(ids('owner')).not.toContain('analysis');
    expect(ids('manager')).not.toContain('analysis');
  });
  it('is named by the switch in every language', () => {
    // Polish puts the name in the accusative there: „Moją analizę”.
    const names = {
      pl: 'Moją analizę',
      en: 'My analysis',
      uk: 'Мій аналіз',
      ru: 'Мой анализ',
      lt: 'Mano analizę',
      de: 'Meine Auswertung',
      fr: 'Mes statistiques',
      es: 'Mi análisis',
      it: 'Le mie statistiche',
      pt: 'A minha análise',
    };
    for (const locale of Object.keys(names) as (keyof typeof names)[])
      expect(JSON.stringify(DICTIONARIES[locale])).toMatch(
        new RegExp(`"viewOwnEarnings":"[^"]*${names[locale]}`),
      );
  });
});
