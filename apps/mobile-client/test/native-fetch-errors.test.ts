import { describe, expect, it } from 'vitest';
import { errorText, formFailure, isNetworkError } from '../src/errors';
import { pl } from '../src/locales/pl';

/** What Expo's fetch throws on phones: FetchError keeps the default name and is no TypeError. */
class FetchError extends Error {
  constructor(message: string) {
    super(`fetch failed: ${message}`);
  }
}

describe('a lost connection on phones', () => {
  it.each(['The Internet connection appears to be offline.', 'Unable to resolve host "api"'])(
    'names the connection and offers a retry: %s',
    (message) => {
      const error = new FetchError(message);
      const retry = () => {};
      expect(isNetworkError(error)).toBe(true);
      expect(errorText(error, pl)).toBe(pl.error.network);
      expect(formFailure(error, pl, retry)).toEqual({ message: pl.error.network, retry });
    },
  );

  it.each([
    new FetchError('The operation was aborted.'),
    new FetchError('Fetch request has been canceled'),
    new Error('Cannot open the link'),
  ])('does not blame the connection for %s', (error) => {
    expect(isNetworkError(error)).toBe(false);
    expect(errorText(error, pl)).toBe(pl.error.generic);
  });
});
