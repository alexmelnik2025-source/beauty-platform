import { expect, it } from 'vitest';
import { ApiError, type CustomerExport, type StaffList } from '../src/api';
import { eraseErrorText, exportText } from '../src/clientPrivacy';
import { DICTIONARIES } from '../src/i18n';
import {
  flags,
  languagesChanged,
  saveLanguages,
  selectedLanguages,
  toggleLanguage,
  toggleLanguageEdit,
} from '../src/profile';

it.each([undefined, null])(
  'treats a missing language list (%s) as empty when editing',
  (languages) => {
    expect(selectedLanguages(languages, {})).toEqual([]);
    expect(languagesChanged(languages, [])).toBe(false);
    const edits = toggleLanguageEdit(languages, {}, 'uk');
    expect(selectedLanguages(languages, edits)).toEqual(['uk']);
    expect(toggleLanguageEdit(languages, edits, 'uk')).toEqual({});
    expect(toggleLanguage(languages, 'uk')).toEqual(['uk']);
    expect(flags(languages)).toBe('');
  },
);

it('keeps new server selections except for explicitly edited languages', () => {
  const edits = toggleLanguageEdit(['en'], {}, 'en');
  expect(selectedLanguages(['en', 'uk', 'pl', 'uk'], edits)).toEqual(['pl', 'uk']);
});

it('only confirms a lost save from a matching profile in a partial roster', async () => {
  const lost = new Error('lost response');
  const save = (rows: unknown) =>
    saveLanguages(
      {
        setStaffLanguages: async () => {
          throw lost;
        },
        staff: async () => rows as StaffList,
      },
      'org',
      'loc',
      'me',
      ['pl'],
    );
  const mine = { id: 'me', languages: ['pl'] };
  await expect(save([null, mine])).resolves.toBe(mine);
  await expect(save(null)).rejects.toBe(lost);
  await expect(save([{ ...mine, id: 'other' }, { id: 'me' }])).rejects.toBe(lost);
});

const contacts = { phone: '+48600000000', email: 'client@example.org' };

it('preserves only the contact fields supplied in each owner export', () => {
  for (const fields of [contacts, { phone: null, email: '' }, {}]) {
    const data = { client: { id: 'c', ...fields } } as CustomerExport;
    expect(JSON.parse(exportText(data))).toStrictEqual(data);
  }
});

it('never includes private details in access refusals or invalid visit counts', () => {
  for (const t of Object.values(DICTIONARIES)) {
    for (const value of [...Object.values(contacts), '   ']) {
      const error = (status: number) =>
        new ApiError(status, value, 'CUSTOMER_HAS_UPCOMING_VISITS', [
          { path: 'upcoming', message: value },
        ]);
      expect(eraseErrorText(error(403), t)).toBe(t.clientPrivacy.ownerOnly);
      expect(eraseErrorText(error(409), t)).toBe(t.clientPrivacy.upcoming);
    }
  }
});
