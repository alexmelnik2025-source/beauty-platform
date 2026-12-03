import { afterEach, expect, it, vi } from 'vitest';
import { createSearchDelay } from '../src/screens/CatalogScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/storage', () => ({ catalogLanguagesStore: {} }));
afterEach(() => vi.useRealTimers());

it('commits only the last edit after the full typing pause', () => {
  vi.useFakeTimers();
  const commit = vi.fn();
  const delay = createSearchDelay(commit);
  for (const edit of ['s', 'sa', 'sal']) {
    delay.schedule(edit);
    vi.advanceTimersByTime(349);
    expect(commit).not.toHaveBeenCalled();
  }
  vi.advanceTimersByTime(1);
  expect(commit.mock.calls).toEqual([['sal']]);
});

it('cancels the queued search on submission or unmount', () => {
  vi.useFakeTimers();
  const commit = vi.fn();
  const delay = createSearchDelay(commit);
  delay.schedule('old');
  delay.cancel();
  vi.runAllTimers();
  expect(commit).not.toHaveBeenCalled();
});
