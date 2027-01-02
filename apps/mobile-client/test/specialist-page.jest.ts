import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ApiError, specialistUrl, type ClientApi } from '../src/api';
import { DICTIONARIES, LANGUAGE_NAMES } from '../src/i18n';
import { SpecialistScreen } from '../src/screens/SpecialistScreen';
import { specialistWords } from '../src/screens/specialistWords';

type NodeProps = { children?: ReactNode };
type ButtonProps = NodeProps & {
  label?: string;
  accessibilityLabel?: string;
  onPress: () => void;
};
const mockButton = jest.fn((props: ButtonProps) => props.children);
const mockText = jest.fn((props: NodeProps) => props.children);
const mockService = jest.fn((_: Record<string, unknown>) => null);
const mockWorks = jest.fn((_: Record<string, unknown>) => null);
jest.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: { OS: 'ios' },
  View: ({ children }: NodeProps) => children,
  ScrollView: ({ children }: NodeProps) => children,
  ActivityIndicator: () => null,
  Text: (props: NodeProps) => mockText(props),
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: NodeProps) => children,
  Heading: (props: NodeProps) => mockText(props),
  ErrorText: (props: NodeProps) => mockText(props),
  Button: (props: ButtonProps) => mockButton(props),
  Pressable: (props: ButtonProps) => mockButton(props),
}));
jest.mock('../src/SalonPhotos', () => ({
  StaffPortfolio: (props: Record<string, unknown>) => mockWorks(props),
}));
jest.mock('../src/storage', () => ({ tokenStore: {} }));
jest.mock('../src/screens/ServiceCard', () => ({
  ServiceCard: (props: Record<string, unknown>) => mockService(props),
}));
jest.mock('../src/screens/search/parts', () => ({ Heart: () => null, Picture: () => null }));
jest.mock('../src/screens/FavoritesView', () => ({ favoriteFailure: () => '' }));
jest.mock('../src/screens/shareTools', () => ({ shareTools: () => ({}) }));
jest.mock('../src/screens/useLargeText', () => ({ useLargeText: () => false }));

const t = DICTIONARIES.pl;
const time = (date: string, at: string) => ({
  start: `${date}T${at}:00Z`,
  date,
  time: at,
  priceGrosze: 14000,
  discountPercent: null,
});
const page = {
  staffId: 'nazar-id',
  handle: 'nazar',
  name: 'Nazar',
  bookable: true,
  today: '2030-01-15',
  salon: { slug: 'studio', name: 'Studio', timezone: 'Europe/Warsaw', currency: 'PLN' },
  profile: {
    photoUrl: null,
    bio: 'Kręcone włosy i naturalne fale.',
    languages: ['pl', 'uk'],
    specialties: ['barber'],
    customSpecialty: null,
    skills: [],
    rating: 4.9,
    reviewCount: 1,
    works: [{ id: 'w', url: '/w.jpg', caption: '', serviceName: '' }],
    services: [
      {
        id: 'cut',
        name: 'Strzyżenie',
        description: null,
        photoUrl: null,
        priceGrosze: 14000,
        durationMinutes: 60,
      },
    ],
  },
  timesFor: 'cut',
  times: [time('2030-01-15', '17:15'), time('2030-01-16', '10:00')],
  timesCheckedUntil: '2030-01-29',
  others: [],
};
const review = {
  id: 'r1',
  rating: 5,
  text: 'Polecam',
  staffName: 'Nazar',
  serviceName: 'Strzyżenie',
  createdAt: '2030-01-10T10:00:00Z',
  reply: null,
};
const onBook = jest.fn();
const onOpenSalon = jest.fn();
const salonReviews = jest.fn<(slug: string, query: object) => Promise<unknown>>();
let root: Root;
beforeEach(() => {
  salonReviews.mockResolvedValue({ enabled: true, items: [review], nextBefore: null });
  jest.useFakeTimers({ now: new Date('2030-01-15T10:00:00Z') });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
    createTextNode: () => ({}),
  });
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: ownerDocument.defaultView,
    document: ownerDocument,
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
      insertBefore: () => undefined,
      appendChild: () => undefined,
      removeChild: () => undefined,
      set textContent(_: string) {},
    }) as unknown as Element,
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.clearAllMocks();
  jest.useRealTimers();
  for (const key of ['IS_REACT_ACT_ENVIRONMENT', 'window', 'document'])
    Reflect.deleteProperty(globalThis, key);
});

const show = (answer: () => Promise<unknown>) =>
  act(async () =>
    root.render(
      createElement(SpecialistScreen, {
        api: {
          specialist: answer,
          salon: async () => ({ brandColor: null }),
          salonReviews,
        } as unknown as ClientApi,
        t,
        locale: 'pl',
        slug: 'studio',
        who: 'nazar',
        name: '',
        signedIn: false,
        onBack: jest.fn(),
        onBook,
        onOpenSalon,
      }),
    ),
  );
const texts = () => mockText.mock.calls.map(([{ children }]) => [children].flat(3).join(''));
const press = (label: string) =>
  mockButton.mock.calls
    .findLast(([p]) => (p.label ?? p.accessibilityLabel)?.replace(/\s/g, ' ') === label)![0]
    .onPress();

it('shows who they are, their own price, times, works and only their reviews', async () => {
  await show(async () => page);
  expect(texts()).toEqual(
    expect.arrayContaining([
      'Nazar',
      'Kręcone włosy i naturalne fale.',
      'Mówi: polski, ukraiński',
      'Najbliższe terminy · Strzyżenie',
      'Dziś',
      'Jutro',
      'Polecam',
    ]),
  );
  expect(salonReviews).toHaveBeenCalledWith('studio', { staffId: 'nazar-id' });
  expect(mockWorks.mock.lastCall![0].staff).toMatchObject({ portfolio: page.profile.works });
  expect(mockService.mock.lastCall![0].service).toMatchObject({
    priceFromGrosze: 14000,
    priceToGrosze: 14000,
  });
  press('Nazar, Dziś, 17:15, 140 zł');
  expect(onBook).toHaveBeenLastCalledWith('studio', 'Studio', {
    serviceId: 'cut',
    staffId: 'nazar-id',
    at: { ...time('2030-01-15', '17:15'), priceGrosze: undefined, staffIds: ['nazar-id'] },
    holdForGuest: true,
  });
  press(t.salon.book);
  expect(onBook).toHaveBeenLastCalledWith('studio', 'Studio', { staffId: 'nazar-id' });
});

it('says until when there is no free time', async () => {
  await show(async () => ({ ...page, times: [] }));
  expect(texts().join('|')).toContain('brak wolnych terminów do: wtorek, 29 stycznia');
});

it('whoever left: the others with their times, and the salon', async () => {
  await show(async () => ({
    ...page,
    bookable: false,
    profile: null,
    timesFor: null,
    times: [],
    others: [
      {
        staffId: 'ilian-id',
        handle: 'ilian',
        name: 'Ilian',
        photoUrl: null,
        specialties: [],
        customSpecialty: null,
        rating: null,
        reviewCount: 0,
        service: { id: 'cut', name: 'Strzyżenie', durationMinutes: 60, priceGrosze: 12000 },
        times: [time('2030-01-15', '18:45')],
      },
    ],
  }));
  expect(texts()).toContain('Nazar już tu nie przyjmuje');
  expect(salonReviews).not.toHaveBeenCalled();
  press('Ilian, Dziś, 18:45, 140 zł');
  expect(onBook.mock.lastCall![2]).toMatchObject({ serviceId: 'cut', staffId: 'ilian-id' });
  press('Zobacz salon');
  expect(onOpenSalon).toHaveBeenCalledWith('studio', 'Studio');
});

it('a link to nobody leads to the salon', async () => {
  await show(() => Promise.reject(new ApiError(404, 'Not found', 'NOT_FOUND')));
  press('Zobacz salon');
  expect(onOpenSalon).toHaveBeenCalledWith('studio', '');
});

it('shares the address the website and the app open', () => {
  const url = (handle: string) =>
    specialistUrl('https://vibni.example/', 'pl', 'studio', { handle, staffId: 'id' });
  expect(url('nazar')).toBe('https://vibni.example/pl/b/studio/nazar');
  expect(url('privacy')).toBe('https://vibni.example/pl/b/studio/id');
});

it('has the words in every language', () => {
  const marks = (text: string) => text.match(/\{\w+\}/g) ?? [];
  expect(Object.keys(specialistWords).sort()).toEqual(Object.keys(LANGUAGE_NAMES).sort());
  for (const words of Object.values(specialistWords))
    for (const [key, text] of Object.entries(specialistWords.pl)) {
      const own = words[key as keyof typeof words];
      expect(own.trim()).toBeTruthy();
      expect(marks(own)).toEqual(marks(text));
    }
});
