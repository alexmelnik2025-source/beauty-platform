import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type ClientPerson } from '../src/api';
import { pl } from '../src/locales/pl';
import { ProfileSettings } from '../src/screens/ProfileSettings';
import { profileWords } from '../src/screens/profile/words';
import { tokenStore } from '../src/storage';

type TextProps = {
  children: string;
  style: { fontSize: number; maxWidth?: string; height?: number };
  numberOfLines?: number;
  allowFontScaling?: boolean;
};
type Row = {
  children: ReactNode;
  accessibilityLabel: string;
  style: { gap: number; height?: number; maxHeight?: number };
  onPress(): void;
};
const texts = new Map<string, TextProps>();
const rows = new Map<string, Row>();
const language = 'Language'.repeat(100);
const value = 'Українська'.repeat(100);
let toggle: {
  value: boolean;
  disabled: boolean;
  accessibilityHint?: string;
  accessibilityState: { busy: boolean };
  onValueChange(value: boolean): Promise<void>;
};
let retry: { a11yLabel: string; onPress(): void } | undefined;

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  Text: (props: TextProps) => {
    texts.set(props.children, props);
    return null;
  },
  Switch: (props: typeof toggle) => {
    toggle = props;
    return null;
  },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: (props: Row) => {
    rows.set(props.accessibilityLabel, props);
    return props.children;
  },
  ErrorText: () => null,
  Button: (props: NonNullable<typeof retry>) => {
    retry = props;
    return null;
  },
}));
vi.mock('../src/storage', () => ({ tokenStore: { get: async () => null } }));
vi.mock('../src/LanguageRow', () => ({
  LanguageRow: ({ renderTrigger }: { renderTrigger: (props: { value: string }) => ReactNode }) =>
    renderTrigger({ value }),
}));
vi.mock('../src/screens/MarketAddress', () => ({ MarketAddress: () => null }));
vi.mock('../src/screens/profile/ProfileIcon', () => ({ ProfileIcon: () => null }));
vi.mock('../src/myData', () => ({ saveMyData: vi.fn() }));

let root: Root;
let api: ClientApi;
beforeEach(() => {
  retry = undefined;
  texts.clear();
  rows.clear();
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
  api = new ClientApi('', tokenStore);
  vi.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

async function renderSettings() {
  await act(async () =>
    root.render(
      createElement(ProfileSettings, {
        api,
        locale: 'pl',
        t: { ...pl, language },
        onLocale: vi.fn(),
        onSignOut: vi.fn(),
        onSessionEnded: vi.fn(),
        onAppearance: vi.fn(),
        onDeleteAccount: vi.fn(),
        busy: new Set<string>(),
        runAction: vi.fn(),
      }),
    ),
  );
}

const person = { id: 'g', email: '', locale: 'pl' as const, receiveVisitSummary: true };

it('requires an email for the legacy default but accepts an explicit opt-out with an empty email', async () => {
  vi.spyOn(api, 'me')
    .mockResolvedValueOnce({ id: person.id, email: '', locale: 'pl' } as ClientPerson)
    .mockResolvedValueOnce({ ...person, receiveVisitSummary: false });
  await renderSettings();
  expect(toggle.disabled).toBe(true);
  expect(retry?.a11yLabel).toBe(`${pl.retry}: ${profileWords.pl.summary}`);
  await act(async () => retry!.onPress());
  expect(toggle).toMatchObject({ disabled: false, value: false });
  expect(toggle.accessibilityHint).toBeUndefined();
});

it('locks the switch through verification and sends one opt-out on a double retry', async () => {
  const verify = Promise.withResolvers<ClientPerson>();
  const save = Promise.withResolvers<ClientPerson>();
  const read = vi
    .spyOn(api, 'me')
    .mockResolvedValueOnce(person)
    .mockReturnValueOnce(verify.promise);
  const write = vi
    .spyOn(api, 'setReceiveVisitSummary')
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockReturnValueOnce(save.promise);
  await renderSettings();
  await act(async () => {
    void toggle.onValueChange(false);
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(toggle).toMatchObject({
    disabled: true,
    value: false,
    accessibilityState: { busy: true },
  });
  expect(retry).toBeUndefined();
  await act(async () => verify.resolve(person));
  expect(toggle).toMatchObject({
    disabled: false,
    value: true,
    accessibilityHint: pl.error.network,
  });
  const repeat = retry!.onPress;
  await act(async () => {
    repeat();
    repeat();
  });
  expect(write.mock.calls).toEqual([[false], [false]]);
  expect(toggle.disabled).toBe(true);
  expect(toggle.accessibilityHint).toBeUndefined();
  await act(async () => save.resolve({ ...person, receiveVisitSummary: false }));
  expect(toggle).toMatchObject({
    disabled: false,
    value: false,
    accessibilityState: { busy: false },
  });
});

it('leaves room for both unbroken language fields at 320px and 200% text', async () => {
  vi.spyOn(api, 'me').mockResolvedValue(person);
  await renderSettings();
  const row = rows.get(language)!.style;
  const label = texts.get(language)!;
  const selected = texts.get(value)!;
  const chevron = texts.get('›')!;
  expect(row.height).toBeUndefined();
  expect(row.maxHeight).toBeUndefined();
  for (const text of [label, selected]) {
    expect(text.numberOfLines).toBeUndefined();
    expect(text.allowFontScaling).not.toBe(false);
    expect(text.style.height).toBeUndefined();
    expect(text.style).toMatchObject({ overflowWrap: 'anywhere', whiteSpace: 'pre-line' });
  }
  expect(label.style).toMatchObject({ flex: 1 });
  expect(selected.style.maxWidth).toMatch(/^\d+%$/);
  // Reserve 16px page gutters, 15px card insets and a 30px icon.
  const inner = 320 - 2 * (16 + 15);
  const selectedWidth = (inner * parseFloat(selected.style.maxWidth!)) / 100;
  const labelWidth = inner - selectedWidth - 30 - 3 * row.gap - 2 * chevron.style.fontSize;
  expect(selectedWidth).toBeGreaterThanOrEqual(2 * selected.style.fontSize);
  expect(labelWidth).toBeGreaterThanOrEqual(2 * label.style.fontSize);
});
