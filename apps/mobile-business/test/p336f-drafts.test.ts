import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { restoreSalonDrafts } from '../src/formDrafts';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
const open = (location = 'salon') => restoreSalonDrafts('user', 'org', location);

beforeEach(() => {
  const records = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    get length() {
      return records.size;
    },
    key: (index: number) => [...records.keys()][index] ?? null,
    getItem: (key: string) => records.get(key) ?? null,
    setItem: (key: string, value: string) => records.set(key, value),
    removeItem: vi.fn((key: string) => records.delete(key)),
  });
});
afterEach(() => vi.unstubAllGlobals());

it('restores cleared and zero values after duplicate late saves of an older version', async () => {
  const store = await open();
  store.set('edit.name', '', 'Old');
  store.set('edit.price', 10, 5);
  store.set('edit.note', '', 'Submitted');
  const sent = store.snapshot();
  store.set('edit.name', 'Old', '');
  store.set('edit.price', 5, 0);
  store.clear('edit.', sent);
  store.clear('edit.', sent);
  const reopened = await open();
  expect(reopened.get('edit.name')?.value).toBe('');
  expect(reopened.get('edit.price')?.value).toBe(0);
  expect(reopened.get('edit.note')).toBeUndefined();
});

it('retries a transient removal on logout without losing isolation between salons', async () => {
  const store = await open();
  store.set('name', '', 'First');
  store.set('note', '', 'Second');
  (await open('other')).set('name', '', 'Other');
  vi.mocked(localStorage.removeItem).mockImplementationOnce(() => {
    throw new Error('Unavailable');
  });
  await store.discard();
  store.set('name', '', 'Late edit');
  expect((await open()).snapshot().size).toBe(0);
  expect((await open('other')).get('name')?.value).toBe('Other');
});

it('continues clearing other fields when one key stays unavailable', async () => {
  const store = await open();
  store.set('name', '', 'First');
  store.set('note', '', 'Second');
  const fail = () => {
    throw new Error('Unavailable');
  };
  vi.mocked(localStorage.removeItem).mockImplementationOnce(fail).mockImplementationOnce(fail);
  await store.discard();
  const restored = await open();
  expect(restored.get('note')).toBeUndefined();
  expect(restored.get('name')?.value).toBe('First');
});
