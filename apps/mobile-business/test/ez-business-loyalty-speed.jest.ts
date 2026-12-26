import { afterEach, expect, it, jest } from '@jest/globals';
import type { BusinessApi, LoyaltyProgram } from '../src/api';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { loyaltySections } from '../src/screens/useLoyaltyLoad';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
afterEach(() => {
  jest.useRealTimers();
});

function setup() {
  const api = {
    loyaltyProgram: jest
      .fn<BusinessApi['loyaltyProgram']>()
      .mockResolvedValue({ version: 1, enabled: false } as LoyaltyProgram),
    loyaltyTransactions: jest.fn(async () => []),
    services: jest.fn(async () => []),
    products: jest.fn(async () => ({ products: [] })),
    loyaltyTiers: jest.fn(async () => ({ tiers: [] })),
    loyaltyBonusRules: jest.fn(async () => ({ rules: [] })),
    staff: jest.fn(async () => []),
  };
  const salon = { orgId: 'org', locationId: 'loc' } as SalonChoice;
  const sections = (choice = salon) => loyaltySections(api as unknown as BusinessApi, choice);
  const open = () =>
    Promise.all(Object.values(sections()).map((load) => load.read(new AbortController().signal)));
  return { api, sections, open, salon };
}

it('reads each section once, reuses successful writes and refreshes only the conflicting section', async () => {
  jest.useFakeTimers();
  const { api, sections, open, salon } = setup();
  await open();
  await open();
  const { program, tiers, promos } = sections();
  await program.save(Promise.resolve({ version: 2, enabled: false } as LoyaltyProgram));
  await tiers.save(Promise.resolve({ ...tiers.fresh()!, periodDays: 180 }));
  await promos.save(Promise.resolve({ ...promos.fresh()!, rules: [] }));
  await open();
  expect(sections().program.fresh()?.version).toBe(2);
  expect(sections().tiers.fresh()?.periodDays).toBe(180);
  for (const read of Object.values(api)) expect(read).toHaveBeenCalledTimes(1);
  tiers.invalidate();
  await open();
  for (const read of Object.values(api))
    expect(read).toHaveBeenCalledTimes(read === api.loyaltyTiers ? 2 : 1);
  expect(sections({ ...salon }).program.fresh()).toBeNull();
  jest.advanceTimersByTime(30001);
  await open();
  expect(api.loyaltyProgram).toHaveBeenCalledTimes(2);
});

it('keeps the newest save when an earlier read and write finish late', async () => {
  const { api, sections } = setup();
  const { program } = sections();
  let finishRead!: (data: LoyaltyProgram) => void;
  let finishWrite!: (data: LoyaltyProgram) => void;
  api.loyaltyProgram.mockReturnValueOnce(
    new Promise((resolve) => {
      finishRead = resolve;
    }),
  );
  const read = program.read(new AbortController().signal);
  const write = program.save(
    new Promise((resolve) => {
      finishWrite = resolve;
    }),
  );
  const latest = { version: 3 } as LoyaltyProgram;
  await program.save(Promise.resolve(latest));
  finishWrite({ version: 2, enabled: false } as LoyaltyProgram);
  finishRead({ version: 1, enabled: false } as LoyaltyProgram);
  expect(await write).toBe(false);
  expect(await read).toBe(latest);
  expect(program.fresh()).toBe(latest);
  expect(api.loyaltyProgram).toHaveBeenCalledTimes(1);
});

it('does not cache failed or cancelled reads', async () => {
  const { api, sections } = setup();
  const { program } = sections();
  api.loyaltyProgram.mockRejectedValueOnce(new Error('offline'));
  await expect(program.read(new AbortController().signal)).rejects.toThrow('offline');
  api.loyaltyProgram.mockReturnValueOnce(new Promise(() => {}));
  const controller = new AbortController();
  const request = program.read(controller.signal);
  controller.abort();
  await expect(request).rejects.toThrow('Screen closed');
  await program.read(new AbortController().signal);
  expect(api.loyaltyProgram).toHaveBeenCalledTimes(3);
});

it('checks transactions on return after activation even if the old history finished late', async () => {
  const { api, sections, open } = setup();
  const { program, history } = sections();
  await open();
  history.invalidate();
  let finish!: (rows: never[]) => void;
  api.loyaltyTransactions.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const old = history.read(new AbortController().signal);
  await program.save(Promise.resolve({ enabled: true, version: 2 } as LoyaltyProgram));
  finish([]);
  await old;
  expect(history.fresh()).toBeNull();
  await open();
  for (const read of Object.values(api))
    expect(read).toHaveBeenCalledTimes(read === api.loyaltyTransactions ? 3 : 1);
});

it.each(['read', 'save'])(
  'keeps the higher program version when the %s finishes first',
  async (first) => {
    const { api, sections } = setup();
    const { program } = sections();
    const saved = { version: 2, enabled: true, cashbackPercent: 5 } as LoyaltyProgram;
    const newer = { ...saved, version: 3, cashbackPercent: 9 };
    let finishSave!: (value: LoyaltyProgram) => void;
    let finishRead!: (value: LoyaltyProgram) => void;
    const save = program.save(
      new Promise((resolve) => {
        finishSave = resolve;
      }),
    );
    api.loyaltyProgram.mockReturnValueOnce(
      new Promise((resolve) => {
        finishRead = resolve;
      }),
    );
    const read = program.read(new AbortController().signal);
    if (first === 'read') {
      finishRead(newer);
      await read;
      finishSave(saved);
    } else {
      finishSave(saved);
      await save;
      finishRead(newer);
    }
    await Promise.all([save, read]);
    expect(program.fresh()).toEqual(newer);
  },
);
