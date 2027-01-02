import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type MarketProfile, type ClientDataExport } from '../src/api';
import { pl } from '../src/locales/pl';
import { ProfileSettings } from '../src/screens/ProfileSettings';
import { ClientMarketContext, useClientMarket } from '../src/clientMarket';
import { addressWords } from '../src/locales/marketAddress';
import { ProfileEmpty, ProfileCatalogContext } from '../src/screens/ProfileEmpty';
type Field = { accessibilityLabel: string; error?: string; onChangeText(value: string): void };
const fields = new Map<string, Field>();
let toggle: (value: boolean) => Promise<void>;
const errors = vi.fn();
const status = vi.fn();

const { share } = vi.hoisted(() => ({ share: vi.fn() }));
const buttons = new Map<string, () => Promise<void>>();
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  Share: { share },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  Text: (props: { role?: string }) => {
    if (props.role === 'status') status(props);
    return null;
  },
  Switch: (props: { onValueChange: typeof toggle }) => {
    toggle = props.onValueChange;
    return null;
  },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  switchTouchTarget: {},
  Chip: () => null,
  FieldInput: (props: Field) => {
    fields.set(props.accessibilityLabel, props);
    return null;
  },
  Button: (props: { label: string; onPress: () => Promise<void> }) => {
    buttons.set(props.label, props.onPress);
    return null;
  },
  ErrorText: (props: { children: string }) => {
    errors(props.children);
    return null;
  },
  Pressable: (props: { accessibilityLabel: string; onPress: () => Promise<void> }) => {
    buttons.set(props.accessibilityLabel, props.onPress);
    return null;
  },
}));
vi.mock('../src/storage', () => ({ tokenStore: { get: async () => null } }));
vi.mock('../src/LanguageRow', () => ({ LanguageRow: () => null }));
vi.mock('../src/screens/profile/ProfileIcon', () => ({ ProfileIcon: () => null }));
const profile: MarketProfile = {
  countries: [
    {
      country: 'PL',
      name: 'Polska',
      defaultLanguage: 'pl',
      currency: 'PLN',
      currencyPrecision: 2,
      addressFields: ['street', 'postalCode', 'city'],
      phonePrefix: '+48',
      localPhonePattern: '^[0-9]{9}$',
      postalCodePattern: '^[0-9]{2}-[0-9]{3}$',
    },
  ],
  selection: {
    country: 'PL',
    address: { street: 'Długa 5', postalCode: '00-001', city: 'Warszawa', phone: '+48501234567' },
  },
};
let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  await act(async () => root.unmount());
  buttons.clear();
  fields.clear();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function settings() {
  const ended = vi.fn();
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  vi.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  vi.spyOn(api, 'me').mockResolvedValue({
    id: 'a',
    email: 'a@example.test',
    locale: 'pl',
    receiveVisitSummary: true,
  });
  vi.spyOn(api, 'marketProfile').mockResolvedValue(profile);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
  function Profile() {
    const value = useClientMarket(api, true, ended);
    return createElement(
      ClientMarketContext.Provider,
      { value },
      createElement(ProfileSettings, {
        api,
        locale: 'pl',
        t: pl,
        onLocale: vi.fn(),
        onAppearance: () => {},
        onDeleteAccount: () => {},
        onSignOut: vi.fn(),
        onSessionEnded: ended,
        busy: new Set<string>(),
        runAction: (_, action) => action(),
      }),
    );
  }
  await act(async () => root.render(createElement(Profile)));
  return { api, ended };
}

const press = (label: string) => buttons.get(label)!();
const data = { exportedAt: '2026-12-31T02:30:00Z', person: { email: '' } } as ClientDataExport;
it.each(['', '   ', '2026-12', '2026-02-30', 'bad/date'])(
  'rejects export date %j and shares a fresh file once on double retry',
  async (exportedAt) => {
    const { api } = await settings();
    const read = vi
      .spyOn(api, 'exportData')
      .mockResolvedValueOnce({ ...data, exportedAt })
      .mockResolvedValue(data);
    await act(async () => press(pl.visits.downloadData));
    expect(share).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalledWith(pl.error.network);
    const retry = pl.retry + ': ' + pl.visits.downloadData;
    await act(async () => {
      await Promise.all([press(retry), press(retry)]);
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(share).toHaveBeenCalledExactlyOnceWith(
      { title: pl.visits.downloadDataTitle, message: JSON.stringify(data, null, 2) },
      { subject: 'my-data-2026-12-31.json', dialogTitle: pl.visits.downloadDataTitle },
    );
  },
);

it.each(['leave', 'new session'])(
  'ignores a late preference rejection after %s',
  async (reason) => {
    const { api, ended } = await settings();
    const pending = Promise.withResolvers<never>();
    vi.spyOn(api, 'setReceiveVisitSummary').mockReturnValue(pending.promise);
    let result: Promise<void>;
    await act(async () => {
      result = toggle(false);
    });
    if (reason === 'leave') await act(async () => root.render(null));
    else vi.spyOn(api, 'sessionId', 'get').mockReturnValue(api.sessionId + 1);
    await act(async () => {
      pending.reject(new ApiError(401, 'Expired'));
      await result;
    });
    expect(ended).not.toHaveBeenCalled();
  },
);

it('keeps field errors local and retries a corrected address only once', async () => {
  const { api } = await settings();
  const save = vi
    .spyOn(api, 'saveMarket')
    .mockRejectedValueOnce(new TypeError())
    .mockImplementation(async (selection) => ({ ...profile, selection }));
  await act(async () => press([...buttons.keys()].find((label) => label.includes('Warszawa'))!));
  const edit = (label: string, value: string) => fields.get(label)!.onChangeText(value);
  const submit = () => press(addressWords.pl.save);
  await act(async () => {
    edit(pl.shipping.street, '  ');
    edit(pl.book.phone, '+380123456789');
  });
  await act(async () => submit());
  expect(save).not.toHaveBeenCalled();
  expect(fields.get(pl.shipping.street)?.error).toBe(pl.shipping.invalid);
  expect(fields.get(pl.book.phone)?.error).toBe(addressWords.pl.invalidPhone);
  await act(async () => {
    edit(pl.shipping.street, ' Test 1 ');
    edit(pl.book.phone, '501 234 567');
  });
  await act(async () => submit());
  expect(errors).toHaveBeenCalledWith(pl.error.network);
  await act(async () => {
    submit();
    submit();
  });
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[1]?.[0].address).toMatchObject({
    street: 'Test 1',
    phone: '+48501234567',
  });
});

it('announces an empty profile and suppresses duplicate catalog taps', async () => {
  await settings();
  const open = vi.fn();
  const message = pl.bonuses.empty;
  const action = pl.catalog.title;
  await act(async () =>
    root.render(
      createElement(
        ProfileCatalogContext.Provider,
        { value: open },
        createElement(ProfileEmpty, { message, action }),
      ),
    ),
  );
  expect(status).toHaveBeenCalledWith(
    expect.objectContaining({ 'aria-live': 'polite', children: message }),
  );
  press(action);
  press(action);
  expect(open).toHaveBeenCalledOnce();
});
