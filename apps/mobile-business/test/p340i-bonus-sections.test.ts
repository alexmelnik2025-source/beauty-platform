import { createElement, useEffect, useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  BusinessApi,
  type LoyaltyAccount,
  type LoyaltyBonusRules,
  type LoyaltyProgram,
  type StaffList,
} from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { ClientBonusSection } from '../src/screens/ClientBonusSection';
import { BonusRulesSection } from '../src/screens/BonusRulesSection';
import { loyaltySections } from '../src/screens/useLoyaltyLoad';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, height: 640, fontScale: 2, scale: 1 }),
}));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState), useEffect: vi.fn(react.useEffect) };
});
const actions = new Map<string, () => void>();
const draft = vi.fn();
vi.mock('../src/formDrafts', () => ({ useFormDraft: () => [draft(), vi.fn(), vi.fn()] }));
vi.mock('../src/ui', async (original) => {
  const ui = await original<typeof import('../src/ui')>();
  return {
    ...ui,
    Button: (props: Parameters<typeof ui.Button>[0]) => {
      actions.set(props.label, props.onPress);
      return createElement(ui.Button, props);
    },
  };
});
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const t = DICTIONARIES.pl;
const account: LoyaltyAccount = {
  customer: { id: 'c', name: 'Ada' },
  mode: 'points',
  tier: null,
  balance: 0,
  lifetimeEarned: 0,
  coupons: [],
  transactions: [],
};
const rule = {
  id: 'r',
  name: 'Promo',
  staff: [],
  weekdays: [1],
  multiplier: 2,
  extraPoints: 0,
  withinDays: null,
};
function setup() {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    orgName: 'Org',
    locationName: 'Salon',
    city: 'Warsaw',
    currency: 'PLN',
    role: 'owner' as const,
  };
  return { api, salon, t, locale: 'pl' as const };
}
afterEach(() => {
  actions.clear();
  vi.clearAllMocks();
});
function client(data: LoyaltyAccount, setLoadError = vi.fn()) {
  const props = setup();
  const onAccount = vi.fn();
  vi.mocked(useState)
    .mockReturnValueOnce([true, vi.fn()])
    .mockReturnValueOnce([0, vi.fn()])
    .mockReturnValueOnce([null, setLoadError]);
  const html = render(
    createElement(ClientBonusSection, {
      ...props,
      account: data,
      customerId: 'c',
      timeZone: 'Europe/Warsaw',
      onAccount,
    }),
  );
  return { html, onAccount, api: props.api };
}
async function promos(rules: unknown[], team: unknown[] = []) {
  const props = setup();
  const sections = loyaltySections(props.api, props.salon);
  await sections.promos.save(Promise.resolve({ rules } as LoyaltyBonusRules));
  await sections.team.save(Promise.resolve(team as StaffList));
  const html = render(
    createElement(BonusRulesSection, { ...props, open: true, onOpen: vi.fn(), general: 5 }),
  );
  return { html, api: props.api, sections };
}
it.each([
  { customer: { id: 'other', name: 'Anna' } },
  { customer: null },
  { transactions: [{ id: ' ', points: 1, balanceAfter: 1, createdAt: '2026-01-01' }] },
])('allows only a retry for an unreliable account %j', (patch) => {
  const { html } = client({ ...account, ...patch } as LoyaltyAccount);
  expect(html).toContain(t.day.refresh);
  expect(actions.has(t.clients.bonus.adjustOpen)).toBe(false);
});
it('does not publish another customer’s account after a double adjustment tap', async () => {
  draft.mockReturnValueOnce({ points: '1,25', reason: 'Correction' });
  const { api, onAccount, html } = client(account);
  expect(html).toContain('aria-label="' + t.clients.bonus.adjustPoints + '"');
  expect(html).toContain('aria-label="' + t.clients.bonus.adjustReason + '"');
  const other = { ...account, customer: { id: 'other', name: 'Anna' } };
  const write = vi.spyOn(api, 'adjustLoyaltyBalance').mockResolvedValue(other);
  const read = vi.spyOn(api, 'loyaltyAccount').mockResolvedValue(other);
  const press = actions.get(t.clients.bonus.adjust)!;
  press();
  press();
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  expect(write).toHaveBeenCalledTimes(1);
  expect(onAccount).not.toHaveBeenCalled();
});
it('offers a retry when the program response omits enabled', async () => {
  const setLoadError = vi.fn();
  const { api } = client(account, setLoadError);
  vi.spyOn(api, 'loyaltyProgram').mockResolvedValue({} as LoyaltyProgram);
  const [load] = vi.mocked(useEffect).mock.calls.find(([, deps]) => deps?.includes(api))!;
  const cleanup = load();
  await Promise.resolve();
  cleanup?.();
  expect(setLoadError).toHaveBeenCalledWith({ text: t.error.generic, attempt: 0 });
});
it('ignores a refresh completed after leaving the customer', async () => {
  let leave: ReturnType<Parameters<typeof useEffect>[0]>;
  vi.mocked(useEffect).mockImplementationOnce((effect) => {
    leave = effect();
  });
  const { api, onAccount } = client({ ...account, balance: NaN });
  const read = vi.spyOn(api, 'loyaltyAccount').mockResolvedValue(account);
  const refresh = actions.get(t.day.refresh)!;
  refresh();
  refresh();
  leave!();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(read).toHaveBeenCalledTimes(1);
  expect(onAccount).not.toHaveBeenCalled();
});
it.each([[{ ...rule, weekdays: [8] }], [{ ...rule, id: ' ' }], [rule, rule]])(
  'blocks replacement for invalid restrictions or row keys %j',
  async (...rules) => {
    const { html } = await promos(rules);
    expect(html).toContain(t.day.refresh);
    expect(actions.has(t.loyalty.bonusChange)).toBe(false);
  },
);
it('offers a team retry for a partial staff list', async () => {
  const { html } = await promos([], [null]);
  expect(html).toContain(t.day.refresh);
  expect(actions.has(t.loyalty.bonusChange)).toBe(false);
});
it('shows empty rules and labels the editor at 320px with double text size', async () => {
  expect((await promos([])).html).toContain(t.loyalty.bonusNone);
  draft.mockReturnValueOnce({ rows: {} });
  const { html, api, sections } = await promos([rule]);
  expect(html).toContain('aria-label="' + fill(t.loyalty.bonusName, { n: '1' }) + '"');
  expect(html).toContain('aria-pressed="true"');
  const write = vi
    .spyOn(api, 'saveLoyaltyBonusRules')
    .mockResolvedValue({ rules: [{ ...rule, weekdays: [0] }] });
  const save = actions.get(t.loyalty.bonusSave)!;
  await Promise.all([save(), save()]);
  expect(write).toHaveBeenCalledTimes(1);
  expect(sections.promos.fresh()).toBeNull();
});
