import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessApi, type LoyaltyProgram, type LoyaltyBonusRules } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { LoyaltyScreen } from '../src/screens/LoyaltyScreen';
import { BonusRulesSection } from '../src/screens/BonusRulesSection';
import { loyaltySections } from '../src/screens/useLoyaltyLoad';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const t = DICTIONARIES.ru;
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
  return { props: { api, salon, t, locale: 'ru' as const }, sections: loyaltySections(api, salon) };
}

it('offers a retry instead of opening the program without service rates', async () => {
  const { props, sections } = setup();
  await sections.program.save(Promise.resolve({ enabled: true, version: 3 } as LoyaltyProgram));
  const html = render(
    createElement(LoyaltyScreen, { ...props, timeZone: 'Europe/Warsaw', onBack: vi.fn() }),
  );
  expect(html).toContain(t.error.generic);
  expect(html).toContain(t.day.refresh);
  expect(html).not.toContain('role="switch"');
});

it('does not open a replacement editor with missing staff restrictions', async () => {
  const { props, sections } = setup();
  await sections.team.save(Promise.resolve([]));
  await sections.promos.save(
    Promise.resolve({
      rules: [
        { id: 'one', name: 'Promo', weekdays: [], multiplier: 2, extraPoints: 0, withinDays: null },
      ],
    } as unknown as LoyaltyBonusRules),
  );
  const html = render(
    createElement(BonusRulesSection, { ...props, open: true, onOpen: vi.fn(), general: 5 }),
  );
  expect(html).toContain(t.error.generic);
  expect(html).toContain(t.day.refresh);
  expect(html).not.toContain(t.loyalty.bonusChange);
});

const clear = vi.fn();
vi.mock('../src/formDrafts', () => ({
  useFormDraft: (key: string, initial: unknown) => [
    key.startsWith('loyalty.cashback.')
      ? { enabled: true }
      : key.startsWith('loyaltyBonus.')
        ? { rows: {} }
        : initial,
    vi.fn(),
    clear,
  ],
}));
const actions = new Map<string, () => Promise<void>>();
vi.mock('../src/ui', async (original) => {
  const ui = await original<typeof import('../src/ui')>();
  return {
    ...ui,
    Button: (props: Parameters<typeof ui.Button>[0]) => {
      actions.set(props.label, props.onPress as () => Promise<void>);
      return createElement(ui.Button, props);
    },
  };
});

it.each(['program', 'promos'] as const)(
  'keeps the %s draft and last snapshot after an incomplete save',
  async (kind) => {
    const { props, sections } = setup();
    clear.mockClear();
    actions.clear();
    if (kind === 'program') {
      await sections.program.save(
        Promise.resolve({ enabled: false, version: 3, earnRules: [] } as unknown as LoyaltyProgram),
      );
      vi.spyOn(props.api, 'saveLoyaltyProgram').mockResolvedValue({
        version: 4,
        enabled: true,
      } as LoyaltyProgram);
      render(
        createElement(LoyaltyScreen, { ...props, timeZone: 'Europe/Warsaw', onBack: vi.fn() }),
      );
    } else {
      await sections.team.save(Promise.resolve([]));
      await sections.promos.save(Promise.resolve({ rules: [] }));
      vi.spyOn(props.api, 'saveLoyaltyBonusRules').mockResolvedValue({} as LoyaltyBonusRules);
      render(
        createElement(BonusRulesSection, { ...props, open: true, onOpen: vi.fn(), general: 5 }),
      );
    }
    const publish = vi.fn();
    sections[kind].onSaved.add(publish);
    await actions.get(kind === 'program' ? t.loyalty.rulesSave : t.loyalty.bonusSave)!();
    expect(clear).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  },
);
