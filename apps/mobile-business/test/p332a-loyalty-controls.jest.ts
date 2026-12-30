import { afterEach, expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { BusinessApi, type LoyaltyProgram } from '../src/api';
import * as drafts from '../src/formDrafts';
import { DICTIONARIES } from '../src/i18n';
import { cashbackForm, cashbackToSave } from '../src/loyalty';
import { LoyaltySaveError, Setting } from '../src/screens/LoyaltyControls';
import { LoyaltyScreen } from '../src/screens/LoyaltyScreen';
import { loyaltySections } from '../src/screens/useLoyaltyLoad';
import * as ui from '../src/ui';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup: render } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

afterEach(() => {
  jest.restoreAllMocks();
});

const program: LoyaltyProgram = {
  mode: 'points',
  stampsPerVisit: 1,
  pointsPerUnit: 10,
  spendUnitGrosze: 5000,
  minSpendGrosze: 0,
  pointsValidityDays: null,
  maxDiscountPercent: 50,
  allowStacking: false,
  marketplaceEnabled: false,
  version: 1,
  enabled: true,
  earnRules: [],
  cashbackPercent: 0,
  minimumBalanceGrosze: 0,
  spendPercent: 0,
  validityMonths: null,
};
const form = cashbackForm(program);

it('describes each setting with its own value, including zero, and skips absent values', () => {
  const html = render(
    ['0%', '', '12'].map((value, i) =>
      createElement(Setting, { key: i, label: 'Setting ' + i, value, onPress: jest.fn() }),
    ),
  );
  const buttons = html.split('<').filter((tag) => tag.includes('role="button"'));
  expect(buttons).toHaveLength(3);
  expect(buttons[1]).not.toContain('aria-describedby');
  for (const [index, value] of [
    [0, '0%'],
    [2, '12'],
  ] as const) {
    const button = buttons[index]!;
    expect(button).toContain('aria-label="Setting ' + index + '"');
    const id = button.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(id).toBeTruthy();
    expect(html.split('id="' + id + '"')[1]?.split('<')[0]).toContain('>' + value);
  }
});

it('announces save errors once when the offline banner owns the network alert', () => {
  const offline = DICTIONARIES.ru.offline.title;
  const error = (message: string) => render(createElement(LoyaltySaveError, { message, offline }));
  expect(error(offline)).toContain(offline);
  expect(error(offline)).not.toContain('role="alert"');
  expect(error(DICTIONARIES.ru.error.generic)).toContain('role="alert"');
});

it.each<[string, string]>([
  ['cashback', ''],
  ['spendCap', ' '],
  ['minBalance', ''],
  ['months', '0'],
])('identifies the invalid field %s before saving', (field, value) => {
  expect(cashbackToSave({ ...form, [field]: value }, 1)).toEqual({ field });
});

it('sends zero amounts and unlimited expiry once even for two presses before rerender', async () => {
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
  const t = DICTIONARIES.ru;
  const props = {
    api,
    salon,
    t,
    locale: 'ru' as const,
    timeZone: 'Europe/Warsaw',
    onBack: jest.fn(),
  };
  const buttons = jest.spyOn(ui, 'Button');
  render(createElement(LoyaltyScreen, props));
  const saveButton = () => buttons.mock.calls.find(([p]) => p.label === t.loyalty.rulesSave)?.[0];
  expect(saveButton()).toBeUndefined();
  await loyaltySections(api, salon).program.save(Promise.resolve(program));
  jest.spyOn(drafts, 'useFormDraft').mockReturnValueOnce([{ months: '' }, jest.fn(), jest.fn()]);
  const save = jest.spyOn(api, 'saveLoyaltyProgram').mockResolvedValue(program);
  render(createElement(LoyaltyScreen, props));
  const button = saveButton()!;
  expect(button.disabled).toBe(false);
  await Promise.all([button.onPress(), button.onPress()]);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith(
    'org',
    expect.objectContaining({
      cashbackPercent: 0,
      spendPercent: 0,
      minimumBalanceGrosze: 0,
      validityMonths: null,
      spendProductIds: [],
      spendServiceIds: [],
    }),
  );
});
