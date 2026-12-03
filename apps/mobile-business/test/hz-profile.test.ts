import { describe, expect, it } from 'vitest';
import { selectedLanguages, toggleLanguageEdit, type SpokenLanguage } from '../src/profile';

describe('unsaved profile languages', () => {
  it('restores both additions and removals alongside untouched server changes', () => {
    const saved: SpokenLanguage[] = ['pl', 'ru'];
    const addEnglish = toggleLanguageEdit(saved, {}, 'en');
    const removePolish = toggleLanguageEdit(saved, addEnglish, 'pl');
    expect(addEnglish).toEqual({ en: true });
    expect(selectedLanguages(['pl', 'uk'], removePolish)).toEqual(['uk', 'en']);
  });

  it('undoing an edit lets that language follow the next profile read', () => {
    const removed = toggleLanguageEdit(['pl'], {}, 'pl');
    expect(selectedLanguages(['pl'], removed)).toEqual([]);
    const restored = toggleLanguageEdit(['pl'], removed, 'pl');
    expect(restored).toEqual({});
    expect(selectedLanguages(['be'], restored)).toEqual(['be']);
  });

  it('toggles the visible value if the server has already applied the draft', () => {
    const edits = toggleLanguageEdit([], {}, 'uk');
    const next = toggleLanguageEdit(['uk'], edits, 'uk');
    expect(selectedLanguages(['uk'], next)).toEqual([]);
  });
});
