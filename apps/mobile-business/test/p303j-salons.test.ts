import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { Location } from '../src/api';
import { pl } from '../src/locales/pl';
import { SalonsScreen } from '../src/screens/SalonsScreen';
import { SalonDraft, settingsForm } from '../src/screens/SalonDraft';

const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web');
  return { ...web, Platform: { ...web.Platform, OS: 'ios' } };
});

it('distinguishes branches even when native screen reader hints are off', () => {
  const html = renderToStaticMarkup(
    createElement(SalonsScreen, {
      t: pl,
      choices: ['Kraków', 'Gdańsk'].map((city) => ({
        orgId: 'org',
        orgName: 'Studio',
        locationId: city,
        locationName: 'Studio',
        city,
        currency: 'PLN',
        role: 'owner' as const,
      })),
      onChoose: vi.fn(),
      onCreate: vi.fn(),
      onSignOut: async () => {},
    }),
  );
  for (const city of ['Kraków', 'Gdańsk']) {
    expect(html).toContain(`aria-label="Studio · ${city} · ${pl.salons.role.owner}"`);
  }
});

it('keeps the assigned drink id when a lost save is confirmed after a rename', () => {
  const location = { name: 'Studio' } as Location;
  const draft = new SalonDraft(settingsForm(location));
  const tea = { key: 'local', name: 'Tea', photoUrl: null };
  const water = { key: 'water', name: 'Water', photoUrl: null };
  draft.change('drinkMenu', [tea, water]);
  const submitted = draft.values;
  const photo = { uri: 'file://local' };
  const milk = { key: 'milk', name: 'Milk', photoUrl: null };
  draft.change('drinkMenu', [water, milk, { ...tea, name: 'Green tea', photo }]);
  const next = draft.afterSave(submitted, {
    ...location,
    drinkMenu: [
      { id: 'server', name: 'Tea', photoUrl: null },
      { id: 'w', name: 'Water', photoUrl: null },
    ],
  });
  expect(next.edits.drinkMenu).toEqual([
    { ...water, key: 'w', id: 'w' },
    milk,
    { ...tea, key: 'server', id: 'server', name: 'Green tea', photo },
  ]);
});
