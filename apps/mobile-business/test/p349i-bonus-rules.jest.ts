import { afterEach, expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { BusinessApi, type LoyaltyBonusRules } from '../src/api';
import { createDraftStore, FormDrafts } from '../src/formDrafts';
import { DICTIONARIES, fill } from '../src/i18n';
import { loyaltyMoney } from '../src/loyalty';
import { loyaltyCount, loyaltyWords } from '../src/loyaltyWords';
import { BonusRulesSection } from '../src/screens/BonusRulesSection';
import * as controls from '../src/screens/LoyaltyControls';
import { loyaltySections } from '../src/screens/useLoyaltyLoad';
import * as ui from '../src/ui';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
}));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

afterEach(() => {
  jest.restoreAllMocks();
});

const t = DICTIONARIES.pl;
const w = loyaltyWords.pl;
const rule = {
  id: 'return',
  name: 'VIP',
  staff: [
    { id: 'a', displayName: 'Anna' },
    { id: 'b', displayName: 'Ewa' },
  ],
  weekdays: [6],
  multiplier: 10,
  extraPoints: 100_000,
  withinDays: 365,
};

async function setup(rules: LoyaltyBonusRules['rules']) {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    role: 'owner' as const,
    city: 'Warszawa',
    orgName: 'Studio',
    locationName: 'Studio',
    currency: 'PLN',
  };
  const { promos, team } = loyaltySections(api, salon);
  await team.save(Promise.resolve([]));
  await promos.save(Promise.resolve({ rules }));
  const store = createDraftStore();
  const buttons = jest.spyOn(ui, 'Button');
  const choices = jest.spyOn(controls, 'Choice');
  const save = jest.spyOn(api, 'saveLoyaltyBonusRules');
  function render(general = 5, open = true) {
    buttons.mockClear();
    choices.mockClear();
    return renderToStaticMarkup(
      createElement(FormDrafts, {
        store,
        children: createElement(BonusRulesSection, {
          api,
          salon,
          t,
          locale: 'pl',
          general,
          open,
          onOpen: jest.fn(),
        }),
      }),
    );
  }
  function press(label: string) {
    const button = buttons.mock.calls.find(([p]) => p.label === label)?.[0];
    if (!button || button.disabled || button.busy) throw new Error('Unavailable button: ' + label);
    return button.onPress();
  }
  return { api, render, press, save, choices, promos, store };
}

it('opens an empty list with a zero count and no specialist shortcut for an empty team', async () => {
  const { render, save } = await setup([]);
  expect(render(0, false)).toContain(loyaltyCount('pl', 'active', 0));
  const html = render(0);
  expect(html).toContain(t.loyalty.bonusNone);
  expect(html).toContain('aria-label="' + w.custom + '"');
  expect(html).toContain('aria-label="' + w.add + ' · ' + w.quiet + '"');
  expect(html).not.toContain('aria-label="' + w.add + ' · ' + w.specialist + '"');
  expect(save).not.toHaveBeenCalled();
});

it.each([
  [0, 0],
  [5, 100_050],
])('shows the full bonus example for base %i at double font size', async (general, total) => {
  const { render } = await setup([rule]);
  const html = render(general);
  const money = (value: number) => loyaltyMoney(value, 'PLN', 'pl');
  expect(html).toContain('×10 · +100000');
  expect(html).toContain(
    fill(w.promoExample, { price: money(100), base: money(general), total: money(total) }),
  );
  expect(html).toContain(fill(t.loyalty.bonusWithinLine, { days: '365' }));
});

it('keeps staff restrictions and zero extra points through a failed double tap and retry', async () => {
  const original = { ...rule, extraPoints: 0 };
  const { render, press, save, choices, promos, store } = await setup([original]);
  render();
  await press(t.loyalty.bonusChange);
  render();
  const ewa = choices.mock.calls.find(([p]) => p.label === 'Ewa')![0];
  expect(ewa.checked).toBe(true);
  ewa.select();
  const html = render();
  for (const [name, checked] of [
    ['Anna', true],
    ['Ewa', false],
  ] as const) {
    const tag = html.split('<').find((part) => part.includes('aria-label="' + name + '"'));
    expect(tag).toContain('role="checkbox"');
    expect(tag).toContain('aria-checked="' + checked + '"');
  }
  const saved = { rules: [{ ...original, staff: original.staff.slice(0, 1) }] };
  save.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(saved);
  const payload = {
    rules: [
      {
        name: 'VIP',
        staffIds: ['a'],
        weekdays: [6],
        multiplier: 10,
        extraPoints: 0,
        withinDays: 365,
      },
    ],
  };
  await Promise.all([press(t.loyalty.bonusSave), press(t.loyalty.bonusSave)]);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith('org', payload);
  expect(store.snapshot().size).toBe(1);
  await press(t.loyalty.bonusSave);
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenLastCalledWith('org', payload);
  expect(store.snapshot().size).toBe(0);
  expect(promos.fresh()).toEqual(saved);
  expect(render()).not.toContain('Ewa');
});

it('preserves a newer draft when the previous editor finishes saving after remount', async () => {
  const { api, render, press, save, choices, promos } = await setup([rule]);
  render();
  await press(t.loyalty.bonusChange);
  render();
  let finish!: (value: LoyaltyBonusRules) => void;
  save.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const pending = press(t.loyalty.bonusSave);

  // Reopen against the same server snapshot while the original write is in flight.
  jest.spyOn(api, 'loyaltyBonusRules').mockResolvedValue({ rules: [rule] });
  await promos.read(new AbortController().signal);
  render();
  choices.mock.calls.find(([p]) => p.label === 'Anna')![0].select();
  finish({ rules: [rule] });
  await pending;
  expect(render()).toContain(t.loyalty.bonusSave);
  expect(choices.mock.calls.map(([p]) => [p.label, p.checked])).toEqual([
    ['Anna', false],
    ['Ewa', true],
  ]);
});
