import { afterEach, expect, it, vi } from 'vitest';
import { draftKey } from '../src/draftScopes';
import { reconcileNativeDrafts } from '../src/storage';
import { restoreSalonDrafts } from '../src/formDrafts';

const { platform, records, secure } = vi.hoisted(() => {
  const records = new Map<string, string>();
  return {
    records,
    platform: { OS: 'web' },
    secure: {
      getItemAsync: vi.fn(async (key: string) => records.get(key) ?? null),
      setItemAsync: vi.fn(async (key: string, value: string) => {
        records.set(key, value);
      }),
      deleteItemAsync: vi.fn(async (key: string) => {
        records.delete(key);
      }),
    },
  };
});
vi.mock('react-native', () => ({ Platform: platform }));
vi.mock('expo-secure-store', () => secure);
const open = (user = 'owner', salon = 'main', org = 'org') => restoreSalonDrafts(user, org, salon);

function webStorage() {
  vi.stubGlobal('localStorage', {
    get length() {
      return records.size;
    },
    key: (index: number) => [...records.keys()][index] ?? null,
    setItem: (key: string, value: string) => records.set(key, value),
    getItem: (key: string) => records.get(key) ?? null,
    removeItem: (key: string) => records.delete(key),
  });
}

afterEach(() => {
  records.clear();
  platform.OS = 'web';
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it.each(['web', 'ios', 'android'])(
  'restores edited fields on restart and removes the submitted version on %s',
  async (os) => {
    platform.OS = os;
    webStorage();
    const first = await open();
    first.set('visit.name', '', 'Anna');
    first.set('visit.paid', true, false);
    first.set('service.form', {}, { description: '', price: 0 });
    await vi.waitFor(async () => expect((await open()).get('service.form')).toBeDefined());
    const restarted = await open();
    expect([...restarted.snapshot()]).toEqual([...first.snapshot()]);
    const submitted = restarted.snapshot();
    restarted.set('visit.name', '', 'New edit');
    restarted.clear('visit.', submitted);
    restarted.reset('service.form', restarted.get('service.form'));
    await vi.waitFor(async () => expect((await open()).get('service.form')).toBeUndefined());
    const afterSave = await open();
    expect([...afterSave.snapshot().keys()]).toEqual(['visit.name']);
    expect(afterSave.get('visit.name')?.value).toBe('New edit');
    afterSave.reset('visit.name', afterSave.get('visit.name'));
    await vi.waitFor(() => expect(records.size).toBe(0));
    expect((await open()).snapshot().size).toBe(0);
  },
);

it('keeps drafts local to the editor session when the profile has no user ID', async () => {
  webStorage();
  const salon = await restoreSalonDrafts(undefined, 'org', 'main');
  salon.set('name', '', 'Anna');
  expect(salon.get('name')?.value).toBe('Anna');
  expect(records.size).toBe(0);
  expect((await restoreSalonDrafts(undefined, 'org', 'main')).get('name')).toBeUndefined();
  await salon.discard();
  expect(salon.get('name')).toBeUndefined();
});

it('isolates identical field names by employee, organization and location and drops them on logout', async () => {
  webStorage();
  const salon = await open();
  salon.set('note', '', 'Private');
  for (const other of [
    await open('other'),
    await open('owner', 'other'),
    await open('owner', 'main', 'other'),
  ]) {
    expect(other.get('note')).toBeUndefined();
    other.set('note', '', 'Other draft');
  }
  await salon.discard();
  salon.set('note', '', 'Late edit');
  expect((await open()).get('note')).toBeUndefined();
  expect((await open('other')).get('note')?.value).toBe('Other draft');
});

it('preserves independent edits and an identical re-edit from another browser tab', async () => {
  webStorage();
  const first = await open();
  first.set('voucher.note', '', 'Gift');
  const second = await open();
  second.set('voucher.note', '', 'Gift');
  first.set('visit.name', '', 'Anna');
  first.clear('voucher.', first.snapshot());
  const restored = await open();
  expect(restored.get('voucher.note')?.value).toBe('Gift');
  expect(restored.get('visit.name')?.value).toBe('Anna');
});

it('completes an in-flight native write before erasing a saved draft', async () => {
  platform.OS = 'ios';
  const salon = await open();
  let finish!: () => void;
  secure.setItemAsync.mockImplementationOnce(
    (key, value) =>
      new Promise<void>((resolve) => {
        finish = () => {
          records.set(key, value);
          resolve();
        };
      }),
  );
  salon.set('name', '', 'A');
  await vi.waitFor(() => expect(secure.setItemAsync).toHaveBeenCalledOnce());
  salon.set('name', '', 'AB');
  salon.reset('name', salon.get('name'));
  expect(secure.deleteItemAsync).not.toHaveBeenCalled();
  finish();
  await vi.waitFor(() => expect(secure.deleteItemAsync).toHaveBeenCalledOnce());
  expect((await open()).get('name')).toBeUndefined();
});

it('keeps forms editable when saved data is damaged or device storage is unavailable', async () => {
  webStorage();
  const first = await open();
  first.set('name', '', 'Anna');
  const key = [...records.keys()][0]!;
  records.set(key, '{');
  const restored = await open();
  expect(restored.snapshot().size).toBe(0);
  vi.stubGlobal('localStorage', undefined);
  const offline = await open();
  offline.set('name', '', 'Eva');
  expect(offline.get('name')?.value).toBe('Eva');
});

it.each(['edit', 'submit'])(
  'does not replay a failed browser write over a later %s in another tab',
  async (action) => {
    webStorage();
    const first = await open();
    first.set('newVisit.note', '', 'Initial');
    const second = await open();
    const write = vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
      throw new Error('Quota exceeded');
    });
    first.set('newVisit.note', '', 'Offline edit');
    write.mockRestore();
    expect(first.get('newVisit.note')?.value).toBe('Offline edit');
    if (action === 'edit') second.set('newVisit.note', '', 'Latest');
    else second.clear('newVisit.', second.snapshot());

    first.set('service.name', '', 'Cut');
    first.set('service.name', '', 'Wash');
    const restored = await open();
    expect(restored.get('newVisit.note')?.value).toBe(action === 'edit' ? 'Latest' : undefined);
    expect(first.get('newVisit.note')?.value).toBe('Offline edit');
    first.set('newVisit.note', '', 'Explicit edit');
    expect((await open()).get('newVisit.note')?.value).toBe('Explicit edit');
  },
);

it('retries a failed browser write when the stored field has not changed', async () => {
  webStorage();
  const salon = await open();
  const write = vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
    throw new Error('Quota exceeded');
  });
  salon.set('newVisit.note', '', 'Keep');
  write.mockRestore();
  salon.set('service.name', '', 'Cut');
  expect((await open()).get('newVisit.note')?.value).toBe('Keep');
});

it('restores the latest unsubmitted edit after a transient native write failure', async () => {
  platform.OS = 'android';
  const salon = await open();
  salon.set('newVisit.note', '', 'Initial');
  await vi.waitFor(() => expect(records.size).toBe(1));
  secure.setItemAsync.mockRejectedValueOnce(new Error('Unavailable'));
  salon.set('newVisit.note', '', 'Latest');
  await vi.waitFor(async () => expect((await open()).get('newVisit.note')?.value).toBe('Latest'));
});

it('does not restore a submitted draft after a transient native delete failure', async () => {
  platform.OS = 'ios';
  const salon = await open();
  salon.set('newVisit.note', '', 'Latest');
  await vi.waitFor(() => expect(records.size).toBe(1));
  secure.deleteItemAsync.mockRejectedValueOnce(new Error('Unavailable'));
  salon.clear('newVisit.', salon.snapshot());
  await vi.waitFor(() => expect(records.size).toBe(0));
});

it('does not replace another tab’s edit when browser storage becomes available again', async () => {
  webStorage();
  const salon = await open();
  salon.set('newVisit.note', '', 'Initial');
  const second = await open();
  vi.stubGlobal('localStorage', undefined);
  salon.set('newVisit.note', '', 'Pending');
  webStorage();
  second.set('newVisit.note', '', 'Latest');
  salon.set('service.name', '', 'Cut');
  expect((await open()).get('newVisit.note')?.value).toBe('Latest');
});

it.each(['ios', 'android'])(
  'finishes a pending write before discarding a revoked salon on %s',
  async (os) => {
    platform.OS = os;
    const store = await open();
    const wait = Promise.withResolvers<void>();
    secure.setItemAsync.mockImplementationOnce(async (key, value) => {
      await wait.promise;
      records.set(key, value);
    });
    store.set('note', '', 'before');
    await vi.waitFor(() => expect(secure.setItemAsync).toHaveBeenCalledOnce());
    const erased = store.discard();
    store.set('note', '', 'late');
    expect(store.snapshot().size).toBe(0);
    wait.resolve();
    await erased;
    expect((await open()).snapshot().size).toBe(0);
  },
);

it.each(['ios', 'android'])('removes only the lost salon on cold start on %s', async (os) => {
  platform.OS = os;
  const first = draftKey('owner', 'org', 'main');
  const second = draftKey('owner', 'other', 'main');
  await reconcileNativeDrafts(draftKey('owner') + '.', [first, second]);
  (await open()).set('note', '', 'private');
  (await open('owner', 'main', 'other')).set('note', '', 'other salon');
  (await open('another')).set('note', '', 'other account');
  await vi.waitFor(() => expect(records.size).toBe(4));
  await reconcileNativeDrafts(draftKey('owner') + '.', [second]);
  expect((await open()).snapshot().size).toBe(0);
  expect((await open('owner', 'main', 'other')).get('note')?.value).toBe('other salon');
  expect((await open('another')).get('note')?.value).toBe('other account');
});
