import { afterEach, expect, it, jest } from '@jest/globals';
import {
  act,
  Children,
  createElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from 'react';
import { ApiError, BusinessApi, type PromoCodeList } from '../src/api';
import { FormField } from '../src/formFields';
import { DICTIONARIES } from '../src/i18n';
import { OfflineError } from '../src/network';
import { promoWords } from '../src/promoWords';
import { Toggle } from '../src/screens/ProductPurchase';
import { PromoCodesScreen } from '../src/screens/PromoCodesScreen';
import type { VisitActionLayout } from '../src/screens/VisitActionLayout';
import { Button, Pressable } from '../src/ui';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
}));

// Mount the screen with real React state and effects, stopping at the native layout.
let mockLayout: Parameters<typeof VisitActionLayout>[0];
jest.mock('../src/screens/VisitActionLayout', () => ({
  VisitActionLayout: (props: typeof mockLayout) => {
    mockLayout = props;
    return null;
  },
}));

const t = DICTIONARIES.pl;
const w = promoWords.pl;
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner' as const,
  city: 'Warszawa',
  orgName: 'Studio',
  locationName: 'Studio',
  currency: 'PLN',
};
const active: PromoCodeList[number] = {
  id: 'a',
  version: 3,
  code: 'LATO',
  percent: 15,
  amountGrosze: null,
  serviceIds: [],
  validUntil: null,
  uses: 2,
  status: 'active',
  firstVisitOnly: false,
  oncePerClient: true,
  maxUses: null,
};
const stopped: PromoCodeList[number] = { ...active, status: 'stopped', version: 4 };
let root: { render(node: ReactNode): void; unmount(): void };

async function open(codes: PromoCodeList = [], locale: keyof typeof promoWords = 'pl') {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const read = jest.spyOn(api, 'promoCodes').mockResolvedValue(codes);
  const save = jest.spyOn(api, 'savePromoCode').mockResolvedValue([active]);
  const stop = jest.spyOn(api, 'stopPromoCode').mockResolvedValue([stopped]);
  await act(async () =>
    root.render(
      createElement(PromoCodesScreen, {
        api,
        t: DICTIONARIES[locale],
        locale,
        salon,
        onBack: jest.fn(),
        services: new Map([
          ['cut', 'Strzyżenie'],
          ['beard', 'Broda'],
          ['wash', 'Mycie'],
        ]),
      }),
    ),
  );
  return { read, save, stop };
}

afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Reflect.deleteProperty(globalThis, 'window');
  jest.restoreAllMocks();
});

type Control = ReactElement<{
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  accessibilityState?: { checked?: boolean; selected?: boolean };
  onPress?: () => void;
  onChangeText?: (value: string) => void;
  disabled?: boolean;
  value?: string;
  error?: string;
  style?: unknown;
}>;

function controls(
  nodes: ReactNode = [mockLayout.children, mockLayout.action, mockLayout.error],
): Control[] {
  const result: Control[] = [];
  Children.forEach(nodes, (node) => {
    if (!isValidElement<Control['props']>(node)) return;
    result.push(node);
    if (node.props.children) result.push(...controls(node.props.children));
  });
  return result;
}

function field(label: string) {
  const input = controls().find(
    (node) => node.type === FormField && node.props.accessibilityLabel === label,
  );
  if (!input?.props.onChangeText) throw new Error('Missing input: ' + label);
  return input.props;
}
async function enter(label: string, value: string) {
  await act(async () => field(label).onChangeText!(value));
}
function button(label: string) {
  const matches = controls().filter(
    ({ type, props }) =>
      (type === Button && props.label === label) ||
      (type === Pressable &&
        (props.accessibilityLabel?.split(',')[0] === label ||
          controls(props.children).some((child) => child.props.children === label))),
  );
  if (matches.length !== 1) throw new Error('Expected one button: ' + label);
  return matches[0]!.props;
}
async function press(label: string) {
  const target = button(label);
  expect(target.disabled).not.toBe(true);
  await act(async () => target.onPress!());
}
const saveLabel = t.happyHours.save;
const add = '+ ' + w.add;

it('preserves active-first API order and dims both ended states, locking only stopped codes', async () => {
  const { read } = await open([
    active,
    {
      ...active,
      id: 'b',
      code: 'ZIMA',
      status: 'expired',
      validUntil: '2024-01-31',
      percent: null,
      amountGrosze: 1250,
      serviceIds: ['cut'],
    },
    { ...stopped, id: 'c', code: 'STOP' },
  ]);
  expect(read).toHaveBeenCalledWith('org', 'loc', expect.any(AbortSignal));
  const rows = controls()
    .filter((node) => node.type === Pressable)
    .map((node) => node.props);
  expect(rows.map((row) => row.accessibilityLabel)).toEqual([
    'LATO, −15 % na wszystkie usługi, Bez terminu · Użycia: 2',
    'ZIMA, −12,50 zł na Strzyżenie, Wygasł 31 stycznia 2024 · Użycia: 2',
    'STOP, −15 % na wszystkie usługi, Zatrzymany · Użycia: 2',
  ]);
  expect(rows[0]!.style).toBeFalsy();
  for (const row of rows.slice(1)) expect(row.style).toMatchObject({ opacity: 0.6 });
  expect(rows.map((row) => row.disabled)).toEqual([false, false, true]);
});

it('attaches validation and duplicate errors to the corresponding fields', async () => {
  const { save } = await open();
  expect(controls().some((node) => node.props.children === w.empty)).toBe(true);
  await press(add);
  await enter(w.code, 'a+');
  await press(saveLabel);
  expect(field(w.code).error).toBe(w.invalid);
  expect(field(w.discount).error).toBeUndefined();
  await enter(w.code, 'LATO');
  await enter(w.discount, '101');
  await press(saveLabel);
  expect(field(w.code).error).toBeUndefined();
  expect(field(w.discount).error).toBe(w.badPercent);
  await press('zł');
  await enter(w.discount, '0');
  await press(saveLabel);
  expect(field(w.discount).error).toBe(w.badAmount);
  expect(save).not.toHaveBeenCalled();
  save.mockRejectedValueOnce(new ApiError(409, 'duplicate', 'PROMO_DUPLICATE'));
  await enter(w.discount, '10');
  await press(saveLabel);
  expect(field(w.code).error).toBe(w.duplicate);
  expect(field(w.discount).error).toBeUndefined();
  await enter(w.code, 'LATO2');
  expect(field(w.code).error).toBeUndefined();
});

it('saves zł in grosze with only the checked services and a valid end date', async () => {
  const { save } = await open();
  await press(add);
  await enter(w.code, ' zima ');
  await press('zł');
  expect(button('zł').accessibilityState?.selected).toBe(true);
  await enter(w.discount, '12,50');
  await press(w.all);
  await press('Strzyżenie');
  await press('Broda');
  await press('Mycie');
  await press('Broda');
  expect(button('Broda').accessibilityState?.checked).toBe(false);
  await press(w.forever);
  await enter(w.until, '2031-02-29');
  await press(saveLabel);
  expect(field(w.until).error).toBe(w.badDate);
  expect(save).not.toHaveBeenCalled();
  await enter(w.until, '2032-02-29');
  await press(saveLabel);
  expect(save).toHaveBeenCalledWith(
    'org',
    'loc',
    {
      code: 'ZIMA',
      percent: null,
      amountGrosze: 1250,
      serviceIds: ['cut', 'wash'],
      validUntil: '2032-02-29',
      firstVisitOnly: false,
      oncePerClient: true,
      maxUses: null,
    },
    undefined,
  );
});

it('clears an existing deadline with Bez terminu and saves a percentage', async () => {
  const dated = { ...active, validUntil: '2031-01-31', percent: null, amountGrosze: 500 };
  const { save } = await open([dated]);
  await press('LATO');
  await press('31 stycznia 2031');
  expect(field(w.until).value).toBe(dated.validUntil);
  await press(w.forever);
  await press('%');
  await enter(w.discount, '15');
  await press(saveLabel);
  expect(save).toHaveBeenCalledWith(
    'org',
    'loc',
    {
      code: 'LATO',
      percent: 15,
      amountGrosze: null,
      serviceIds: [],
      validUntil: null,
      firstVisitOnly: false,
      oncePerClient: true,
      maxUses: null,
    },
    dated,
  );
  expect(button('LATO').accessibilityLabel).toContain(w.forever);
});

it('allows cancelling the stop and locks the returned code after confirmation', async () => {
  const { stop, save } = await open([active]);
  await press('LATO');
  await press(w.stop);
  expect(controls().some((node) => node.props.children === w.confirm)).toBe(true);
  await press(t.happyHours.cancel);
  expect(field(w.code).value).toBe('LATO');
  await press(w.stop);
  expect(stop).not.toHaveBeenCalled();
  await press(w.stop);
  expect(stop).toHaveBeenCalledTimes(1);
  expect(stop).toHaveBeenCalledWith('org', 'loc', active);
  expect(save).not.toHaveBeenCalled();
  expect(button('LATO').disabled).toBe(true);
  expect(button('LATO').accessibilityLabel).toContain(w.stopped);
});

it('keeps the draft after losing connection and retries the same save on demand', async () => {
  const { save } = await open();
  save.mockRejectedValueOnce(new OfflineError());
  await press(add);
  await enter(w.code, 'LATO');
  await enter(w.discount, '15');
  await press(saveLabel);
  expect(controls(mockLayout.error).map((node) => node.props.children)).toContain(t.error.network);
  expect(field(w.code).value).toBe('LATO');
  expect(field(w.discount).value).toBe('15');
  expect(save).toHaveBeenCalledTimes(1);
  await press(saveLabel);
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
  expect(mockLayout.error).toBeNull();
  expect(button('LATO').accessibilityLabel).toContain('15 %');
});

it('keeps an impossible deadline visible instead of rolling it into March when choosing services', async () => {
  const { save } = await open([active]);
  await press('LATO');
  await press(w.forever);
  await enter(w.until, '2031-02-29');
  await press(w.all);
  expect(
    controls()
      .map((node) => node.props.children)
      .filter((value) => typeof value === 'string'),
  ).toContain('2031-02-29');
  await press(saveLabel);
  expect(field(w.until).error).toBe(w.badDate);
  expect(save).not.toHaveBeenCalled();
});

function toggle(label: string) {
  const found = controls().find(
    (node) => node.type === Toggle && (node.props as { label?: string }).label === label,
  );
  if (!found) throw new Error('Missing switch: ' + label);
  return found.props as unknown as { value: boolean; onChange: (value: boolean) => void };
}

it('saves the first-visit and once-per-client switches and the total limit, with its error at the field', async () => {
  const { save } = await open();
  await press(add);
  // A new code starts as codes always worked: once per client, nothing else.
  expect(toggle(w.firstVisitOnly).value).toBe(false);
  expect(toggle(w.oncePerClient).value).toBe(true);
  expect(field(w.maxUses).value).toBe('');
  await enter(w.code, 'START');
  await enter(w.discount, '10');
  await act(async () => toggle(w.firstVisitOnly).onChange(true));
  await act(async () => toggle(w.oncePerClient).onChange(false));
  await enter(w.maxUses, '0');
  await press(saveLabel);
  expect(field(w.maxUses).error).toBe(w.badLimit);
  expect(field(w.code).error).toBeUndefined();
  expect(save).not.toHaveBeenCalled();
  await enter(w.maxUses, '50');
  expect(field(w.maxUses).error).toBeUndefined();
  await press(saveLabel);
  expect(save).toHaveBeenCalledWith(
    'org',
    'loc',
    {
      code: 'START',
      percent: 10,
      amountGrosze: null,
      serviceIds: [],
      validUntil: null,
      firstVisitOnly: true,
      oncePerClient: false,
      maxUses: 50,
    },
    undefined,
  );
});

it('shows "used 12 of 50" in the list, opens the saved settings and clears the limit', async () => {
  const limited = { ...active, uses: 12, maxUses: 50, firstVisitOnly: true, oncePerClient: false };
  const { save } = await open([limited]);
  expect(button('LATO').accessibilityLabel).toBe(
    'LATO, −15 % na wszystkie usługi, Bez terminu · Użycia: 12 z 50',
  );
  await press('LATO');
  expect(toggle(w.firstVisitOnly).value).toBe(true);
  expect(toggle(w.oncePerClient).value).toBe(false);
  expect(field(w.maxUses).value).toBe('50');
  await enter(w.maxUses, '');
  await act(async () => toggle(w.oncePerClient).onChange(true));
  await press(saveLabel);
  expect(save).toHaveBeenCalledWith(
    'org',
    'loc',
    expect.objectContaining({ firstVisitOnly: true, oncePerClient: true, maxUses: null }),
    limited,
  );
});

const discountHints = [
  { locale: 'pl', integer: 'liczbę całkowitą', range: '0,01–100 000' },
  { locale: 'en', integer: 'whole number', range: '0.01–100 000' },
  { locale: 'uk', integer: 'ціле число', range: '0,01–100 000' },
  { locale: 'ru', integer: 'целое число', range: '0,01–100 000' },
] as const;

it.each(discountHints)(
  'explains why a fractional percentage is rejected in $locale',
  async ({ locale, integer }) => {
    const { save } = await open([], locale);
    const words = promoWords[locale];
    await press('+ ' + words.add);
    await enter(words.code, 'LATO');
    await enter(words.discount, locale === 'en' ? '12.5' : '12,5');
    await press(DICTIONARIES[locale].happyHours.save);
    expect(save).not.toHaveBeenCalled();
    expect(field(words.discount).error).toContain(integer);
  },
);

it.each(discountHints)(
  'shows both amount limits above the maximum in $locale',
  async ({ locale, range }) => {
    const { save } = await open([], locale);
    const words = promoWords[locale];
    await press('+ ' + words.add);
    await enter(words.code, 'LATO');
    await press('zł');
    await enter(words.discount, '100000.01');
    await press(DICTIONARIES[locale].happyHours.save);
    expect(save).not.toHaveBeenCalled();
    expect(field(words.discount).error).toContain(range);
    await enter(words.discount, range.split('–')[1]!);
    await press(DICTIONARIES[locale].happyHours.save);
    expect(save).toHaveBeenCalledTimes(1);
  },
);

it('keeps everything typed when another person changed the code meanwhile', async () => {
  const { read, save } = await open([active]);
  await press('LATO');
  await enter(w.code, 'LATO20');
  await enter(w.discount, '20');
  const newer = { ...active, version: 4, oncePerClient: false, validUntil: '2031-01-31' };
  read.mockResolvedValue([newer]);
  save.mockRejectedValueOnce(new ApiError(409, 'conflict', 'VERSION_CONFLICT'));
  await press(saveLabel);
  expect(field(w.code).value).toBe('LATO20');
  expect(field(w.discount).value).toBe('20');
  await press(saveLabel);
  expect(save).toHaveBeenLastCalledWith(
    'org',
    'loc',
    expect.objectContaining({
      code: 'LATO20',
      percent: 20,
      oncePerClient: false,
      validUntil: '2031-01-31',
    }),
    newer,
  );
});

it('keeps the typed code when the list cannot be read after a conflict', async () => {
  const { read, save } = await open([active]);
  await press('LATO');
  await enter(w.code, 'LATO20');
  read.mockRejectedValueOnce(new OfflineError());
  save.mockRejectedValueOnce(new ApiError(409, 'conflict', 'VERSION_CONFLICT'));
  await press(saveLabel);
  read.mockResolvedValue([{ ...active, version: 4 }]);
  await press(t.retry);
  expect(field(w.code).value).toBe('LATO20');
});

it('compares with the other version without replacing what was typed', async () => {
  const { read, save } = await open([active]);
  await press('LATO');
  await enter(w.code, 'LATO20');
  read.mockResolvedValue([{ ...active, version: 4 }]);
  save.mockRejectedValueOnce(new ApiError(409, 'conflict', 'VERSION_CONFLICT'));
  await press(saveLabel);
  // The card of the other version is there to be read: a stray tap must not wipe the form.
  const card = button('LATO');
  if (!card.disabled) await act(async () => card.onPress!());
  expect(field(w.code).value).toBe('LATO20');
});
