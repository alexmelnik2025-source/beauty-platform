import { expect, it, vi } from 'vitest';
import { TabBar } from '../src/TabBar';
import { pl } from '../src/locales/pl';

vi.mock('../src/TabBarLens', () => ({ TabBarLens: () => null }));

it('keeps the home, market, visits and profile destinations in order', () => {
  const view = TabBar({ t: pl, selected: 'visits', onSelect: vi.fn() });
  expect(view.props.tabs).toEqual([
    { id: 'home', label: 'Główna' },
    { id: 'market', label: 'Market' },
    { id: 'visits', label: 'Wizyty' },
    { id: 'profile', label: 'Profil' },
  ]);
  expect(view.props.selected).toBe('visits');
});
