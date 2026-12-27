import { expect, it, jest } from '@jest/globals';
import { ApiError, ClientApi, type ClientWaitlistEntry } from '../src/api';
import { answerOffer, minutesLeft, offerTitle, windowLabel } from '../src/waitlistOffer';
import { createElement, type ReactElement } from 'react';
import { WaitlistOfferCard } from '../src/screens/WaitlistOfferCard';
import { pl } from '../src/locales/pl';
import { DICTIONARIES } from '../src/i18n';

jest.mock('react-native', () => ({ Text: 'span', View: 'div' }));
jest.mock('../src/ui', () => ({
  colors: { line: '#ddd' },
  FieldInput: ({ accessibilityLabel }: { accessibilityLabel: string }) => accessibilityLabel,
  Button: ({ label }: { label: string }) => label,
  ErrorText: 'span',
}));
const { renderToStaticMarkup } = jest.requireActual<{
  renderToStaticMarkup: (node: ReactElement) => string;
}>('react-dom/server');
const expiresAt = '2026-12-15T10:15:00Z';
const entry = {
  id: 'entry',
  salon: { timezone: 'Europe/Warsaw' },
  offer: { date: '2026-12-15', time: '12:00', expiresAt, needsPhone: true },
} as ClientWaitlistEntry;

it('shows the offered time and the salon-local deadline with remaining whole or partial minutes', () => {
  expect(offerTitle(entry.offer!, 'Europe/Warsaw', 'pl')).toMatch(/12:00 — potwierdź do 11:15$/);
  for (const [ms, minutes] of [
    [60001, 2],
    [59999, 1],
    [0, 0],
    [-1000, 0],
  ] as const) {
    expect(minutesLeft(expiresAt, Date.parse(expiresAt) - ms)).toBe(minutes);
  }
  expect(windowLabel(entry, 'pl')).toBe('cały dzień');
  expect(windowLabel({ windowFrom: '12:00', windowTo: '19:00' }, 'pl')).toBe('12:00–19:00');
});
it('validates only the required confirmation phone and recognizes a lost offer', async () => {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const send = jest.spyOn(api, 'respondToOffer').mockResolvedValue(entry);
  expect(await answerOffer(api, entry, 'confirm', 'bad')).toBe('badPhone');
  expect(send).not.toHaveBeenCalled();
  expect(await answerOffer(api, entry, 'confirm', '600 111 222')).toBe('confirm');
  expect(send).toHaveBeenLastCalledWith('entry', 'confirm', '+48600111222');
  send.mockRejectedValueOnce(new ApiError(410, 'expired', 'OFFER_GONE'));
  expect(await answerOffer(api, entry, 'decline', '')).toBe('offerGone');
  expect(send).toHaveBeenLastCalledWith('entry', 'decline', undefined);
});

it('renders the offer and requests a phone only when the salon needs it', () => {
  jest.useFakeTimers().setSystemTime(new Date('2026-12-15T10:14:30Z'));
  try {
    for (const needsPhone of [true, false]) {
      const html = renderToStaticMarkup(
        createElement(WaitlistOfferCard, {
          entry: { ...entry, offer: { ...entry.offer!, needsPhone } },
          api: new ClientApi('', { get: async () => null, set: async () => {} }),
          t: pl,
          locale: 'pl',
          onResult: jest.fn(),
          onSessionEnded: jest.fn(),
        }),
      );
      for (const text of ['Zwolnił się termin', 'Zostało 1 min', 'Potwierdź', 'Odrzuć'])
        expect(html).toContain(text);
      expect(html.includes(pl.book.phone)).toBe(needsPhone);
    }
  } finally {
    jest.useRealTimers();
  }
});

it('keeps a booking confirmed elsewhere when declining a stale offer alongside another offer', async () => {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const other = { ...entry, id: 'other' };
  const send = jest
    .spyOn(api, 'respondToOffer')
    .mockImplementation(async (id) =>
      id === entry.id
        ? { ...entry, status: 'booked', offer: null }
        : { ...other, status: 'waiting', offer: null },
    );
  const results = await Promise.all(
    [entry, other].map((item) => answerOffer(api, item, 'decline', '')),
  );
  expect(results).toEqual(['confirm', 'decline']);
  expect(send.mock.calls).toEqual([
    [entry.id, 'decline', undefined],
    [other.id, 'decline', undefined],
  ]);
});

it.each([
  ['sq', 'Koha e mbetur: {min} min'],
  ['ru', 'На подтверждение: {min} мин'],
  ['uk', 'На підтвердження: {min} хв'],
] satisfies [keyof typeof DICTIONARIES, string][])(
  'shows the remaining confirmation time in %s',
  (locale, label) => {
    for (const minutes of [1, 2, 5]) {
      jest.useFakeTimers().setSystemTime(Date.parse(expiresAt) - minutes * 60_000);
      try {
        const html = renderToStaticMarkup(
          createElement(WaitlistOfferCard, {
            entry,
            api: new ClientApi('', { get: async () => null, set: async () => {} }),
            t: DICTIONARIES[locale],
            locale,
            onResult: jest.fn(),
            onSessionEnded: jest.fn(),
          }),
        );
        expect(html).toContain(label.replace('{min}', String(minutes)));
      } finally {
        jest.useRealTimers();
      }
    }
  },
);
