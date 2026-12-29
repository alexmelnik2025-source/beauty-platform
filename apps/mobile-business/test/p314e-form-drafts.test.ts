import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { restoreSalonDrafts } from '../src/formDrafts';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));

const open = () => restoreSalonDrafts('owner', 'org', 'salon');

beforeEach(() => {
  const records = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    get length() {
      return records.size;
    },
    key: (index: number) => [...records.keys()][index] ?? null,
    getItem: (key: string) => records.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => records.set(key, value)),
    removeItem: vi.fn((key: string) => records.delete(key)),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it('never replays a failed first edit after observing another tab’s newer draft and its removal', async () => {
  const first = await open();
  const second = await open();
  vi.mocked(localStorage.setItem).mockImplementationOnce(() => {
    throw new Error('Quota exceeded');
  });
  first.set('service.name', '', 'Old');
  second.set('service.name', '', 'New');
  first.set('client.name', '', 'Anna');
  expect((await open()).get('service.name')?.value).toBe('New');
  second.clear('service.', second.snapshot());
  first.set('client.name', '', 'Eva');
  const restored = await open();
  expect(restored.get('service.name')).toBeUndefined();
  expect(restored.get('client.name')?.value).toBe('Eva');
  expect(first.get('service.name')?.value).toBe('Old');
  first.set('service.name', '', 'Explicit edit');
  expect((await open()).get('service.name')?.value).toBe('Explicit edit');
});

it('removes a saved draft after a transient storage failure even without further edits', async () => {
  const salon = await open();
  salon.set('service.name', '', 'Cut');
  salon.set('client.name', '', 'Anna');
  const submitted = salon.snapshot();
  salon.set('service.price', '', '50');
  vi.mocked(localStorage.removeItem).mockImplementationOnce(() => {
    throw new Error('Storage unavailable');
  });
  salon.clear('service.', submitted);
  const restored = await open();
  expect(restored.get('service.name')).toBeUndefined();
  expect(restored.get('service.price')?.value).toBe('50');
  expect(restored.get('client.name')?.value).toBe('Anna');
});

it('rechecks the revision before retrying a late reset after another tab edits the same value', async () => {
  const first = await open();
  first.set('service.name', '', 'Cut');
  const submitted = first.get('service.name');
  const second = await open();
  vi.mocked(localStorage.removeItem).mockImplementationOnce(() => {
    second.set('service.name', '', 'Cut');
    throw new Error('Storage unavailable');
  });
  first.reset('service.name', submitted);
  expect((await open()).get('service.name')?.value).toBe('Cut');
});
