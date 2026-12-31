import { expect, it, vi } from 'vitest';
import { recentSalonsStore } from '../src/storage';

const secure = vi.hoisted(() => ({ setItemAsync: vi.fn(), getItemAsync: vi.fn() }));
vi.mock('expo-secure-store', () => secure);
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

it('reports a failed history clear without blocking the next native write', async () => {
  const salon = { name: 'Studio I042', slug: 'studio-i042' };
  let stored = JSON.stringify([salon]);
  secure.getItemAsync.mockImplementation(async () => stored);
  secure.setItemAsync
    .mockRejectedValueOnce(new Error('Storage full'))
    .mockImplementation(async (_key, value: string) => {
      stored = value;
    });
  await expect(recentSalonsStore.clear()).rejects.toThrow('Storage full');
  await expect(recentSalonsStore.get()).resolves.toEqual([salon]);
  await recentSalonsStore.clear();
  await expect(recentSalonsStore.get()).resolves.toEqual([]);
});
