import { afterEach, expect, it, jest } from '@jest/globals';
import React, { createElement, type ReactNode } from 'react';
import { BusinessApi, type Location } from '../src/api';
import { pl } from '../src/locales/pl';
import { OfflineError } from '../src/network';
import { LanguagePicker } from '../src/screens/LanguagePicker';
import { SalonDraft, SalonDraftInput, settingsForm } from '../src/screens/SalonDraft';
import { SetupCard } from '../src/screens/SetupCard';
import { StaffAlertSettingsSection } from '../src/screens/StaffAlertSettingsSection';
import { alertSettingsWords } from '../src/screens/staffAlertSettingsWords';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup: render } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const api = new BusinessApi('', { get: async () => null, set: async () => {} });
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner' as const,
  currency: 'PLN',
  city: 'Łódź',
  orgName: 'Studio',
  locationName: 'Studio',
};
afterEach(() => {
  jest.restoreAllMocks();
});

it('keeps the input label and the latest draft while a save is pending', () => {
  const location = { name: 'Studio', postalCode: '90-001' } as Location;
  const draft = new SalonDraft(settingsForm(location));
  draft.change('postalCode', '90-002');
  const submitted = draft.values;
  draft.change('postalCode', '90-003');
  const next = draft.afterSave(submitted, { ...location, postalCode: '90-002' });
  expect(next.edits).toEqual({ postalCode: '90-003' });
  const html = render(
    createElement(SalonDraftInput, {
      draft: next,
      field: 'postalCode',
      accessibilityLabel: pl.salon.postalCode,
    }),
  );
  expect(html).toContain('aria-label="' + pl.salon.postalCode + '"');
  expect(html).toContain('90-003');
});

it('offers a labelled retry when offline reads fail without a message', () => {
  jest
    .spyOn(React, 'useState')
    .mockReturnValueOnce([null, jest.fn()])
    .mockReturnValueOnce([{ cause: new OfflineError() }, jest.fn()]);
  const html = render(createElement(SetupCard, { api, salon, t: pl, onOpen: jest.fn() }));
  expect(html).toContain(pl.error.network);
  expect(html).toContain(pl.day.refresh + ': ' + pl.setup.title);
  expect(html).not.toContain('role="progressbar"');
});

it('names all language buttons and marks only Ukrainian as selected', () => {
  jest.spyOn(React, 'useState').mockReturnValueOnce([true, jest.fn()]);
  const html = render(createElement(LanguagePicker, { locale: 'uk', t: pl, onLocale: jest.fn() }));
  for (const name of ['PL · Polski', 'UA · Українська', 'RU · Русский', 'EN · English']) {
    const tag = html.split('<').find((part) => part.includes('aria-label="' + name + '"'));
    expect(tag).toContain('aria-pressed="' + name.startsWith('UA') + '"');
  }
});

it('exposes checked switches and the context of selected alert values', () => {
  jest
    .spyOn(React, 'useState')
    .mockReturnValueOnce([true, jest.fn()])
    .mockReturnValueOnce([
      {
        awaitingApproval: true,
        awaitingApprovalHours: 4,
        tillDifferenceGrosze: 1000,
        lowStock: false,
      },
      jest.fn(),
    ]);
  const html = render(
    createElement(StaffAlertSettingsSection, { api, salon, t: pl, locale: 'pl' }),
  );
  const words = alertSettingsWords.pl;
  for (const [label, checked] of [
    [words.awaitingApproval, true],
    [words.lowStock, false],
  ] as const) {
    const tag = html.split('<').find((part) => part.includes('aria-label="' + label + '"'));
    expect(tag).toContain('role="switch"');
    expect(tag).toContain('aria-checked="' + checked + '"');
  }
  for (const [label, value] of [
    [words.after, '4 godz.'],
    [words.tillDifference, '10 zł'],
  ]) {
    const tags = html.split('<');
    expect(tags.find((tag) => tag.includes('aria-label="' + label + '"'))).toContain(
      'role="group"',
    );
    expect(tags.find((tag) => tag.includes('aria-label="' + value + '"'))).toContain(
      'aria-pressed="true"',
    );
  }
});
