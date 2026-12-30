import { expect, it, vi } from 'vitest';
import {
  birthdayFields,
  birthdayFromFields,
  birthdayText,
  knownBirthday,
  rememberBirthday,
} from '../src/birthday';
import { marketCardLink, parseDeepLink } from '../src/deepLink';
import { shareSalon } from '../src/share';
vi.mock('../src/config', () => ({ WEB_URL: 'https://example.com' }));

const id = '0f8fad5b-d9cb-469f-a165-70867728950e';

it.each(['exp://%zz', 'exps://bad%2Fhost'])(
  'rejects an invalid Expo host in %s for both routes',
  (base) => {
    expect(parseDeepLink(base + '/--/b/studio')).toBeNull();
    expect(marketCardLink(base + '/--/market/products/' + id)).toBeUndefined();
  },
);

it('keeps Expo IPv6 addresses with a port', () => {
  expect(marketCardLink('exp://[::1]:8081/--/market/products/' + id)).toBe(id);
});

it('round trips leap day and keeps its removal over a stale profile', () => {
  const person = { id: 'p325m', birthday: '02-29' };
  const { day, month } = birthdayFields(knownBirthday(person));
  expect(birthdayFromFields(day, month)).toEqual({ birthday: '02-29' });
  expect(birthdayFromFields('30', month)).toEqual({ problem: 'day' });
  rememberBirthday(person.id, null);
  expect(birthdayText(knownBirthday(person), 'pl')).toBeNull();
  rememberBirthday(person.id, '02-29');
  expect(birthdayText(knownBirthday(person), 'pl')).toBe('29 lutego');
});

const content = { title: 'Studio', message: 'Visit', url: 'https://example.com/s/studio' };

it('joins duplicate taps through browser cancellation and allows a fresh retry', async () => {
  const webShare = vi
    .fn()
    .mockRejectedValueOnce({ name: 'AbortError' })
    .mockResolvedValueOnce(undefined);
  const copy = vi.fn();
  const send = () => shareSalon({ ...content }, { webShare, copy });
  expect(await Promise.all([send(), send()])).toEqual(['cancelled', 'cancelled']);
  expect(webShare).toHaveBeenCalledTimes(1);
  expect(await send()).toBe('shared');
  expect(copy).not.toHaveBeenCalled();
});

it('does not report success or copy after an incomplete native reply', async () => {
  const native = vi.fn().mockResolvedValue({});
  const copy = vi.fn();
  expect(await shareSalon(content, { native, copy })).toBe('failed');
  expect(copy).not.toHaveBeenCalled();
});
