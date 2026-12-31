import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { Location } from '../src/api';
import { placeByAddress } from '../src/placeByAddress';
import type { FoundPlace } from '../src/placeQueries';
import { SalonDraft, settingsForm } from '../src/screens/SalonDraft';
import { placeWords, SalonPlace } from '../src/screens/SalonPlace';

const words = placeWords.en;
const address = { addressLine: 'Prosta 10', city: 'Warszawa', postalCode: '00-850', country: 'PL' };
const result = { latitude: 52.23, longitude: 21.01 };
const lookup = jest.mocked(placeByAddress);

jest.mock('../src/placeByAddress', () => ({ findsPlaces: true, placeByAddress: jest.fn() }));
jest.mock('../src/screens/HistoryScreen', () => ({
  withNetworkTimeout: (request: Promise<unknown>) => request,
}));

type Action = { label: string; busy?: boolean; onPress: () => Promise<void> };
const buttons = new Map<string, Action>();
function MockButton(props: Action) {
  useLayoutEffect(() => {
    buttons.set(props.label, props);
    return () => {
      buttons.delete(props.label);
    };
  }, [props]);
  return null;
}
let status: ReactNode;
function MockText({ role, children }: { role?: string; children: ReactNode }) {
  useLayoutEffect(() => {
    if (role === 'status') status = children;
    return () => {
      status = undefined;
    };
  }, [role, children]);
  return null;
}
jest.mock('../src/ui', () => ({ Button: MockButton, colors: {} }));
jest.mock('react-native', () => ({
  StyleSheet: { create: (styles: object) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  Text: MockText,
}));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  lookup.mockReset();
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function renderPlace(fields: Partial<typeof address> = {}) {
  const draft = new SalonDraft(
    settingsForm({ ...address, ...fields, latitude: 50, longitude: 19 } as Location),
  );
  act(() => root.render(createElement(SalonPlace, { draft, locale: 'en', onFound: jest.fn() })));
  return draft;
}
function find() {
  return buttons.get(words.find)!;
}

it.each([{ addressLine: '' }, { addressLine: '   ' }, { city: '  ' }])(
  'asks for a complete address without searching for %j',
  async (fields) => {
    const draft = renderPlace(fields);
    await act(async () => find().onPress());
    expect(lookup).not.toHaveBeenCalled();
    expect(status).toBe(words.noAddress);
    expect(draft.dirty).toBe(false);
  },
);

it('reports an unknown address and keeps the saved map position', async () => {
  lookup.mockResolvedValueOnce(null);
  const draft = renderPlace();
  await act(async () => find().onPress());
  expect(lookup).toHaveBeenCalledWith(address);
  expect(status).toBe(words.unknown);
  expect(draft.dirty).toBe(false);
  expect(buttons.has(words.show)).toBe(true);
  expect(find().busy).toBe(false);
});

it('keeps the pin after a failed lookup and accepts a successful retry', async () => {
  lookup.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(result);
  const draft = renderPlace();
  await act(async () => find().onPress());
  expect(status).toBe(words.failed);
  expect(draft.dirty).toBe(false);
  expect(find().busy).toBe(false);

  await act(async () => find().onPress());
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(status).toBe(words.found);
  expect(draft.edits).toEqual({ coordinates: '52.23, 21.01' });
});

it('ignores a late match when the owner has entered new coordinates', async () => {
  let resolve!: (place: FoundPlace) => void;
  lookup.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const draft = renderPlace();
  let pending!: Promise<void>;
  act(() => {
    pending = find().onPress();
  });
  expect(find().busy).toBe(true);
  act(() => draft.change('coordinates', '51.1, 17.03'));
  await act(async () => {
    resolve(result);
    await pending;
  });
  expect(draft.values.coordinates).toBe('51.1, 17.03');
  expect(status).toBeUndefined();
  expect(find().busy).toBe(false);
});
