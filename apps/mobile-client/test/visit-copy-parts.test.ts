import { beforeEach, expect, it, vi } from 'vitest';
import { joinCopy, MAX_PARTS, readHead, splitCopy } from '../src/visitCopyParts';
import { visitCopyStore } from '../src/visitCopyStore';

const disk = vi.hoisted(() => new Map<string, string>());
const failing = vi.hoisted(() => ({ after: Infinity }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => disk.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    if (failing.after-- <= 0) throw new Error('locked');
    disk.set(key, value);
  },
  deleteItemAsync: async (key: string) => void disk.delete(key),
}));
beforeEach(() => {
  disk.clear();
  failing.after = Infinity;
});

const long = JSON.stringify({ text: 'Стрижка — Łopuszańska 💈 '.repeat(120) });

it('keeps every value of the secure storage under its limit, in any alphabet', async () => {
  await visitCopyStore.set(long);
  expect(disk.size).toBeGreaterThan(2);
  for (const value of disk.values()) expect(Buffer.byteLength(value)).toBeLessThan(2048);
  expect(JSON.parse((await visitCopyStore.get())!)).toEqual(JSON.parse(long));
});

it('does not read a save that was cut short, and erases everything', async () => {
  await visitCopyStore.set(long);
  vi.spyOn(Date, 'now').mockReturnValueOnce(1);
  failing.after = 1;
  await visitCopyStore.set(long);
  expect(await visitCopyStore.get()).toBeNull();
  failing.after = Infinity;
  const save = visitCopyStore.set(long);
  await visitCopyStore.clear();
  await save;
  expect(disk.size).toBe(0);
});

it('refuses a text that is too long and a damaged head', () => {
  expect(splitCopy('x'.repeat(1800 * MAX_PARTS + 1), 'a')).toBeNull();
  for (const head of [null, '', 'a', 'a:0', 'a:99', 'a:x']) expect(readHead(head)).toBeNull();
  expect(joinCopy('a', ['a:1', null])).toBeNull();
});
