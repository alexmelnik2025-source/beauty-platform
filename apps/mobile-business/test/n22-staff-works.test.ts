import React, { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi, TeamPortfolio } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { StaffWorks, StaffWorksPage } from '../src/screens/StaffWorks';
import { worksWords } from '../src/screens/worksWords';

type Control = { accessibilityLabel?: string; onPress?: () => void; children?: unknown };
const controls = vi.hoisted(() => new Set<Control>());
vi.mock('react-native', async () => {
  const { useLayoutEffect } = await import('react');
  const Mounted = (props: Control) => {
    useLayoutEffect(() => {
      controls.add(props);
      return () => void controls.delete(props);
    }, [props]);
    return props.children ?? null;
  };
  const Leaf = (props: Control) => {
    Mounted(props);
    return null;
  };
  const Plain = (props: Control) => props.children ?? null;
  return {
    View: Plain,
    ScrollView: Plain,
    Modal: Plain,
    Text: Leaf,
    TextInput: Leaf,
    Pressable: Mounted,
    Image: () => null,
    ActivityIndicator: () => null,
    Appearance: { getColorScheme: () => 'light' },
    BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
    AppState: { addEventListener: () => ({ remove: vi.fn() }) },
    Linking: {},
    StyleSheet: { create: (x: unknown) => x, absoluteFill: {}, hairlineWidth: 1 },
    Platform: { OS: 'ios', select: (x: { default?: unknown }) => x.default },
    useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  };
});
vi.mock('expo-image-picker', () => ({}));
vi.mock('../src/screens/InvibState', () => ({ ReviewSwitch: () => null, WorkState: () => null }));

const t = DICTIONARIES.pl;
const work = (id: string) => ({
  id,
  url: '/' + id,
  caption: 'Taper ' + id,
  serviceName: 'Cut',
  invib: null,
});
const person = (name: string, more: Partial<TeamPortfolio[number]> = {}) => ({
  staffId: name,
  name,
  photoUrl: null,
  active: true,
  editable: true,
  works: [] as ReturnType<typeof work>[],
  ...more,
});
const salon = { orgId: 'org', locationId: 'loc', role: 'owner' as const } as never;
const label = (text: string) => [...controls].find((c) => c.accessibilityLabel === text);
const said = () => [...controls].flatMap((c) => c.children).filter((c) => typeof c === 'string');

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
const shared = (api: object) => ({
  api: { absoluteUrl: (url: string) => url, ...api } as unknown as BusinessApi,
  salon,
  t,
  locale: 'pl' as const,
});

it('lists everybody with three works, and a plus only where the person may add', async () => {
  const people = [
    person('Nazar', { works: ['1', '2', '3', '4'].map(work) }),
    person('Ilian', { editable: false }),
    person('Dawny', { active: false, works: [work('5')] }),
  ];
  const onOpen = vi.fn();
  const teamPortfolio = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue(people);
  await act(async () =>
    root.render(createElement(StaffWorks, { ...shared({ teamPortfolio }), onOpen })),
  );
  await act(async () => label(t.retry)!.onPress!());
  expect(label('Nazar · Prace: 4')).toBeDefined();
  expect(label('Ilian · Brak prac')).toBeDefined();
  expect(label('Nazar · Taper 1')).toBeUndefined();
  expect(label('Nazar · Taper 4')).toBeDefined();
  const plus = (name: string) => label(`${t.salonProfile.addWork} · ${name}`);
  expect(plus('Ilian')).toBeUndefined();
  expect(plus('Dawny')).toBeUndefined();
  plus('Nazar')!.onPress!();
  label('Dawny · Prace: 1')!.onPress!();
  expect(onOpen.mock.calls).toEqual([
    [people[0], true],
    [people[2], false],
  ]);
});

it('shows one person with the form behind the button, the same portfolio as in the team', async () => {
  const portfolio = vi.fn().mockResolvedValue([work('1')]);
  const services = vi.fn().mockResolvedValue([{ id: 'cut', name: 'Cut', staffIds: ['Nazar'] }]);
  const render = (who: TeamPortfolio[number], adding: boolean) =>
    act(async () =>
      root.render(
        createElement(StaffWorksPage, {
          ...shared({ portfolio, services }),
          key: who.name + adding,
          person: who,
          adding,
          onBack: vi.fn(),
        }),
      ),
    );
  await render(person('Nazar'), false);
  expect(portfolio).toHaveBeenCalledWith('org', 'loc', 'Nazar');
  expect(label(t.salonProfile.caption)).toBeUndefined();
  await act(async () => label(t.salonProfile.addWork)!.onPress!());
  expect(label(t.salonProfile.caption)).toBeDefined();
  await render(person('Nazar'), true);
  expect(label(t.salonProfile.caption)).toBeDefined();
  await render(person('Dawny', { active: false }), false);
  expect(label(t.salonProfile.addWork)).toBeUndefined();
  expect(label(t.staffProfile.photoRemove + ' · Taper 1')).toBeDefined();
  await render(person('Ilian', { editable: false }), false);
  expect(said()).toContain('Taper 1');
  expect(label(t.staffProfile.photoRemove + ' · Taper 1')).toBeUndefined();
});

it.each(LOCALES)('has the words in %s', (locale) => {
  expect(worksWords[locale].count).toContain('{n}');
  expect(worksWords[locale].none).toMatch(/\S/);
});
