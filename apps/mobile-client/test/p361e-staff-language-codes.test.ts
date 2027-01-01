import { expect, it } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { staffLanguageCodes } from '../src/staffLanguageCodes';

it('omits the entire language badge when the server sends only unknown codes or display aliases', () => {
  const languages = JSON.parse('["zz","UA","BY","zz"]');
  expect(staffLanguageCodes(languages, DICTIONARIES.en)).toBeNull();
});

it('keeps full names in the same order as short codes outside the five common languages', () => {
  const languages = JSON.parse('["vi","zz","fr","vi","sq"]');
  expect(staffLanguageCodes(languages, DICTIONARIES.en)).toEqual({
    text: 'SQ FR VI',
    label: 'Speaks: Albanian, French, Vietnamese',
  });
});
