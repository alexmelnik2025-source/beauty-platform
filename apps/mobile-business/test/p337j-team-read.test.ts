import { expect, it, vi } from 'vitest';
import { pl } from '../src/locales/pl';
import { useTeamRead } from '../src/team';

const updates = vi.fn();
let unmount: () => void;
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => [initial, updates],
  useRef: (current: unknown) => ({ current }),
  useCallback: (callback: unknown) => callback,
  useEffect: (setup: () => () => void) => {
    unmount = setup();
  },
}));

it('ignores late data, errors and loading changes after leaving the team screen', async () => {
  const read = vi.fn().mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('offline'));
  const { reload } = useTeamRead(read, pl);
  const retry = reload();
  unmount();
  updates.mockClear();
  await expect(retry).resolves.toBeNull();
  expect(updates).not.toHaveBeenCalled();
});
