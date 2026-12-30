import { expect, it, jest } from '@jest/globals';
import { savedReducer, useSavedProducts } from '../src/screens/market/useSavedProducts';
import { visitRows } from '../src/screens/visitRows';

jest.mock('react-native', () => ({ Platform: { OS: 'web' } }));
jest.mock('react', () => ({
  useReducer: (_: unknown, initial: unknown) => [initial, mockDispatch],
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void) => effect(),
}));

let mockState: ReturnType<typeof savedReducer>;
function mockDispatch(action: Parameters<typeof savedReducer>[1]) {
  mockState = savedReducer(mockState, action);
}
const initial = { ids: [], loaded: false, dirty: false };

it('finishes loading after malformed JSON and keeps a heart tapped during the read', async () => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const getItem = jest.fn(() => '["broken"');
  const setItem = jest.fn();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem, setItem },
  });
  try {
    mockState = initial;
    useSavedProducts().toggle('first');
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(getItem).toHaveBeenCalledWith('beauty.market.saved');
    expect(setItem).not.toHaveBeenCalled();
    expect(mockState).toEqual({ ids: ['first'], loaded: true, dirty: true });
  } finally {
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

it('matches padded saved ids to their product before deduplication and early removal', () => {
  const load = [null, ' catalog-1 ', ['bad'], 'catalog-1', false, {}, '\t', ' p2\n', 'p2'];
  expect(savedReducer(initial, { load })).toEqual({
    ids: ['catalog-1', 'p2'],
    loaded: true,
    dirty: false,
  });
  const tapped = savedReducer(initial, { toggle: 'catalog-1' });
  expect(savedReducer(tapped, { load }).ids).toEqual(['p2']);
});

it('starts a new day when visits reappear after an empty result', () => {
  const visit = { date: '2027-01-01' };
  const visits = [visit, { date: visit.date }, { date: '2026-12-31' }];
  expect(visitRows([], 20)).toEqual([]);
  expect(visitRows(visits, 0)).toEqual([]);
  expect(visitRows(visits, 1)).toEqual([{ visit, startsDay: true }]);
  expect(visitRows(visits, 20).map((row) => row.startsDay)).toEqual([true, false, true]);
});
