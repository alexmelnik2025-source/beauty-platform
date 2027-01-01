import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { BusinessApi, type LegalTemplates, type Location, type Organization } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { LegalScreen } from '../src/screens/LegalScreen';
import { SalonDraft } from '../src/screens/SalonDraft';

const mockTexts = new Set<ReactNode>();
jest.mock('react-native', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    ...jest.requireActual<object>('react-native-web'),
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
    View: ({ children }: { children: ReactNode }) => children,
    Text: ({ children }: { children: ReactNode }) => {
      React.useLayoutEffect(() => {
        mockTexts.add(children);
        return () => void mockTexts.delete(children);
      }, [children]);
      return null;
    },
  };
});
jest.mock('../src/FormScrollView', () => ({
  FormGroup: ({ children }: { children: ReactNode }) => children,
  FormScrollView: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('../src/ui', () => ({
  ...jest.requireActual<object>('../src/ui'),
  Card: ({ children }: { children: ReactNode }) => children,
  Pressable: ({ children }: { children: ReactNode }) => children,
  Button: () => null,
}));

let root: { render(node: ReactNode): void; unmount(): void };
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('ignores ready texts requested before the last save when they arrive late', async () => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
  const t = DICTIONARIES.pl;
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const answers: ((value: LegalTemplates) => void)[] = [];
  jest
    .spyOn(api, 'legalTemplates')
    .mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
  jest.spyOn(api, 'organization').mockResolvedValue({ id: 'org', name: 'Studio' } as Organization);
  const salon = {
    orgId: 'org',
    orgName: 'Studio',
    locationId: 'loc',
    locationName: 'Studio',
    city: '',
    role: 'owner',
    currency: 'PLN',
  } as const;
  const show = (version: number) => {
    const location = {
      id: 'loc',
      version,
      name: 'Studio',
      country: 'PL',
      bookingTerms: '',
      privacyPolicy: '',
    } as unknown as Location;
    return act(async () =>
      root.render(
        createElement(LegalScreen, {
          locale: 'pl',
          api,
          t,
          salon,
          location,
          draft: SalonDraft.restore(location, null),
          busy: false,
          error: '',
          info: '',
          blocked: false,
          save: async () => true,
          onBack: () => {},
        }),
      ),
    );
  };
  await show(1);
  await show(2);
  const texts = { bookingTerms: 'B', privacyPolicy: 'P' };
  await act(async () => answers[1]!({ ...texts, missing: [] } as unknown as LegalTemplates));
  expect(mockTexts).toContain(t.settings.legal.filled);
  await act(async () =>
    answers[0]!({ ...texts, missing: ['{KONTAKT}'] } as unknown as LegalTemplates),
  );
  expect(mockTexts).toContain(t.settings.legal.filled);
  expect(mockTexts).not.toContain(t.settings.legal.fillIn);
});
