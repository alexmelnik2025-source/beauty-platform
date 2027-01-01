import { describe, expect, it } from 'vitest';
import { stateWords } from '../../web/components/stateWords';
import { LOCALES } from '../../web/lib/i18n/languages';

/** The web cabinet of a salon in the USA (owner's "yes" of 01.01.2027). */
describe('web cabinet: the state of a US salon', () => {
  it('has its words in every language of the website', () => {
    expect(Object.keys(stateWords).sort()).toEqual([...LOCALES].sort());
    for (const words of Object.values(stateWords)) {
      for (const key of ['state', 'choose', 'hint'] as const) {
        expect(words[key].trim()).not.toBe('');
      }
    }
  });
});
