import { beforeEach, expect, it, vi } from 'vitest';
import { readDraft, restoreSalonDrafts } from '../src/formDrafts';

let saved: string | null;
const write = vi.fn(async (_key: string, value: string) => {
  saved = value;
});
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: async () => saved,
  setItemAsync: write,
  deleteItemAsync: async () => {
    saved = null;
  },
}));

const reopen = () => restoreSalonDrafts('owner', 'org', 'salon');

beforeEach(() => {
  saved = null;
  write.mockReset();
});

it('repairs only damaged fields in a mixed native record and preserves explicit clears on restart', async () => {
  saved = JSON.stringify({
    name: { val: 'broken' },
    tags: [],
    note: null,
    staff: {},
    reminders: { value: false },
  });
  const form = await reopen();
  expect([...form.snapshot().keys()].sort()).toEqual(['reminders', 'staff']);
  expect(readDraft(form.get('staff'), 'default')).toBeUndefined();
  form.set('name', 'Anna', (name) => name + ' B');
  await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());

  const restarted = await reopen();
  expect(readDraft(restarted.get('name'), '')).toBe('Anna B');
  expect(readDraft(restarted.get('staff'), 'default')).toBeUndefined();
  expect(readDraft(restarted.get('reminders'), true)).toBe(false);
  expect(JSON.parse(saved!)).not.toHaveProperty('tags');
  expect(JSON.parse(saved!)).not.toHaveProperty('note');
});

it('skips the failed snapshot and intermediate edits when typing continues during a device write', async () => {
  const form = await reopen();
  let fail!: (reason: Error) => void;
  write.mockImplementationOnce(
    () =>
      new Promise<void>((_, reject) => {
        fail = reject;
      }),
  );
  form.set('note', '', 'A');
  await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
  form.set('note', '', 'AB');
  form.set('note', '', 'ABC');
  fail(new Error('Device locked'));
  await vi.waitFor(() => expect(saved).not.toBeNull());
  expect(write).toHaveBeenCalledTimes(2);
  expect((await reopen()).get('note')?.value).toBe('ABC');
});

it('recovers unsaved edits on the next field change after both device writes fail', async () => {
  const form = await reopen();
  const locked = new Error('Device locked');
  write.mockRejectedValueOnce(locked).mockRejectedValueOnce(locked);
  form.set('note', '', 'Keep');
  await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  expect(saved).toBeNull();
  expect(form.get('note')?.value).toBe('Keep');

  form.set('name', '', 'Anna');
  await vi.waitFor(() => expect(saved).not.toBeNull());
  const restarted = await reopen();
  expect(restarted.get('note')?.value).toBe('Keep');
  expect(restarted.get('name')?.value).toBe('Anna');
});
