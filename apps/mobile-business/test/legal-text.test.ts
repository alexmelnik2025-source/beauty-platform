import { expect, it } from 'vitest';
import { drinkEmoji } from '../src/drinkEmoji';
import { legalBlocks, markValues } from '../src/legalText';
import { findLanguages, nativeName } from '../src/profile';

it('turns the small part of Markdown into blocks for a phone', () => {
  expect(
    legalBlocks(
      [
        '# Regulamin',
        '',
        '## 1. Kto',
        '',
        '1. Rezerwacje prowadzi **Studio**,',
        '   NIP 123.',
        '2. Kontakt: [strona](https://example.com).',
        '',
        '- telefon',
        '',
        'Zwykły tekst',
        'w dwóch liniach.',
        '',
        '| Cel | Podstawa |',
        '| --- | --- |',
        '| Wizyta | Umowa |',
      ].join('\n'),
    ),
  ).toEqual([
    { kind: 'title', text: 'Regulamin' },
    { kind: 'heading', text: '1. Kto' },
    { kind: 'item', mark: '1.', text: 'Rezerwacje prowadzi Studio, NIP 123.' },
    { kind: 'item', mark: '2.', text: 'Kontakt: strona.' },
    { kind: 'item', mark: '•', text: 'telefon' },
    { kind: 'text', text: 'Zwykły tekst w dwóch liniach.' },
    { kind: 'item', mark: '•', text: 'Wizyta — Umowa' },
  ]);
  expect(legalBlocks('')).toEqual([]);
});

it('marks only what was filled in, the longest value first', () => {
  const text = 'Studio DR Sp. z o.o. (Studio DR), najpóźniej 2 godziny przed wizytą.';
  const parts = markValues(text, ['Studio DR', 'Studio DR Sp. z o.o.', null, '', '(']);
  expect(parts.map((part) => part.text).join('')).toBe(text);
  expect(parts.filter((part) => part.filled).map((part) => part.text)).toEqual([
    'Studio DR Sp. z o.o.',
    'Studio DR',
    'najpóźniej 2 godziny przed wizytą',
  ]);
  expect(markValues('a.b', ['a+b'])).toEqual([{ text: 'a.b', filled: false }]);
});

it('guesses a picture from the drink name', () => {
  expect(
    ['Kawa', 'Чёрный чай', 'Woda', 'Cappuccino', 'Сік', 'Lemoniada', ''].map(drinkEmoji),
  ).toEqual(['☕', '🍵', '💧', '🥛', '🧃', '🥤', '🥤']);
});

it('finds a language by its own name or by its name in the app', () => {
  const codes = (typed: string) => findLanguages(typed, 'ru').map((l) => l.code);
  expect(codes('deu')).toEqual(['de']);
  expect(codes(' НЕМ ')).toEqual(['de']);
  expect(codes('zzz')).toEqual([]);
  expect(nativeName('UA · Українська')).toBe('Українська');
  expect(nativeName('Polski')).toBe('Polski');
});
