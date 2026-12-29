import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ClientApi } from '../src/api';
import { matchingPlaces } from '../src/screens/home/homePlaces';
import { savedPlaces } from '../src/screens/home/homePosition';
import { useRecentDetails } from '../src/screens/home/useRecentDetails';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-secure-store', () => ({}));
vi.mock('../src/clientLocation', () => ({}));
afterEach(() => vi.unstubAllGlobals());

it.each([null, { city: 42 }, { city: 'Warszawa', addressLine: {} }])(
  'keeps matching districts alongside a damaged row %j',
  (row) => {
    const items = [row, { city: 'Warszawa', addressLine: 'Prosta 2, Wola' }];
    expect(matchingPlaces(items as Parameters<typeof matchingPlaces>[0], 'wol')).toEqual([
      'Warszawa, Wola',
    ]);
  },
);

it('keeps the city even if the street field is malformed', () => {
  const items = [{ city: 'Łódź', addressLine: 1 }] as unknown as Parameters<
    typeof matchingPlaces
  >[0];
  expect(matchingPlaces(items, 'lodz')).toEqual(['Łódź']);
});

it('restores two distinct recent places without duplicate row keys', async () => {
  vi.stubGlobal('localStorage', {
    getItem: () => JSON.stringify(['Warszawa', 'Warszawa', 'Łódź']),
  });
  expect(await savedPlaces()).toEqual(['Warszawa', 'Łódź']);
});

const studio = { slug: 'studio', name: 'Studio' };
it.each([
  { items: {}, expected: [] },
  { items: [null, studio], expected: [studio] },
])('returns searchable recent details for $items', async ({ items, expected }) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
  const api = { directory: async () => ({ items }) } as unknown as ClientApi;
  const render = vi.fn();
  function History() {
    render(useRecentDetails(api, 'pl', true, [studio], [], []).get(studio.name));
    return null;
  }
  try {
    await act(async () => root.render(createElement(History)));
    expect(render).toHaveBeenLastCalledWith(expected);
  } finally {
    await act(async () => root.unmount());
  }
});
