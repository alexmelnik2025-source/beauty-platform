import { afterEach, expect, it, vi } from 'vitest';
import { readDraft, restoreSalonDrafts } from '../src/formDrafts';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
afterEach(() => vi.unstubAllGlobals());

it.each(['unreadable', 'truncated', 'missing value'])(
  'isolates field damage (%s) while restoring a salon draft',
  async (damage) => {
    const prefix = 'beauty.business.drafts.v1.1-u.1-o.1-s.';
    const records = new Map([
      [prefix + 'name', damage === 'truncated' ? '{' : '{"revision":"abc","val":"broken"}'],
      [prefix + 'price', '{"value":"0"}'],
      [prefix + 'optional', '{"revision":"xyz"}'],
    ]);
    vi.stubGlobal('localStorage', {
      length: records.size,
      key: (i: number) => [...records.keys()][i],
      getItem(key: string) {
        if (damage === 'unreadable' && key === prefix + 'name') throw new Error('Read failed');
        return records.get(key);
      },
      setItem: (key: string, value: string) => records.set(key, value),
    });
    const store = await restoreSalonDrafts('u', 'o', 's');
    expect(readDraft(store.get('name'), 'Default')).toBe('Default');
    expect(store.get('price')?.value).toBe('0');
    expect(readDraft(store.get('optional'), 'Default')).toBeUndefined();
    store.set('name', 'Default', (name) => name.trim() + '!');
    expect(store.get('name')?.value).toBe('Default!');
  },
);
