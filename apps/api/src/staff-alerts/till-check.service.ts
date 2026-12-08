import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { responseSchema } from '../common/openapi';
import type { MembershipContext } from '../common/request-context';
import type { Location } from '../generated/prisma/client';
import { LocationAccessService } from '../organizations/location-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { otherPaymentsOfDay } from '../reports/till-close.service';
import { localDateSchema } from '../scheduling/scheduling.schemas';
import { addDays } from '../scheduling/time';
import { DEFAULT_STAFF_ALERT_SETTINGS } from './staff-alerts.schemas';

export const tillCheckQuerySchema = z.object({ date: localDateSchema });
export const tillCardSchema = z.object({
  date: localDateSchema,
  /** The card terminal's total of the day; null removes it. */
  countedCardGrosze: z.number().int().min(0).max(100_000_000).nullable(),
});
export type TillCardInput = z.infer<typeof tillCardSchema>;

const money = (what: string) => z.number().int().describe(`${what}, in hundredths`);
const side = (what: string) =>
  z.strictObject({
    expectedGrosze: money(`What the ${what} payments of the day should be`).nullable(),
    countedGrosze: money(`What was counted (${what})`).nullable(),
    differenceGrosze: z
      .number()
      .int()
      .nullable()
      .describe('Counted minus expected; null — not counted yet'),
    warning: z.boolean().describe('The difference is larger than the salon’s threshold'),
  });

export const tillCheckSchema = responseSchema(
  'TillCheck',
  z.strictObject({
    date: z.string(),
    currency: z.string(),
    thresholdGrosze: money('From what difference «Zamknij kasę» warns (salon setting)'),
    cash: side('cash').describe('From «Zamknij kasę» (counted cash vs what should be in the till)'),
    card: side('card').describe('The terminal’s total vs the card payments of the day'),
    week: z
      .strictObject({
        from: z.string().describe('Monday of the week of `date`'),
        to: z.string().describe('`date` (the week up to this day)'),
        cashDifferenceGrosze: z.number().int().describe('Sum of the cash differences'),
        cardDifferenceGrosze: z.number().int().describe('Sum of the card differences'),
        countedDays: z.number().int().describe('Days whose till was counted'),
        warningDays: z.number().int().describe('Days with a difference over the threshold'),
      })
      .describe('The week so far: what the differences add up to'),
  }),
);
export type TillCheckResponse = z.infer<typeof tillCheckSchema>;

/**
 * AU-C3 (owner 08.12.2026): «Kontrola kasy» at «Zamknij kasę» — when the counted cash or the
 * card terminal's total differ from what the visits brought by more than the salon's threshold
 * (10 zł unless set), the app warns; and it adds the differences of the week. Only a warning:
 * nothing about money, visits or the till is changed. Owners and managers, as «Zamknij kasę».
 */
@Injectable()
export class TillCheckService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
  ) {}

  async get(m: MembershipContext, locationId: string, date: string): Promise<TillCheckResponse> {
    const location = await this.access.writable(m, locationId);
    return this.view(location, date);
  }

  async setCard(
    m: MembershipContext,
    userId: string,
    locationId: string,
    input: TillCardInput,
  ): Promise<TillCheckResponse> {
    const location = await this.access.writable(m, locationId);
    const date = new Date(`${input.date}T00:00:00Z`);
    const key = { locationId_date: { locationId, date } };
    if (input.countedCardGrosze === null) {
      await this.prisma.tillCardCount.deleteMany({ where: { locationId, date } });
    } else {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { name: true },
      });
      const data = { countedCardGrosze: input.countedCardGrosze, countedByName: user?.name ?? '' };
      await this.prisma.tillCardCount.upsert({
        where: key,
        create: { locationId, date, ...data },
        update: data,
      });
    }
    return this.view(location, input.date);
  }

  private async view(location: Location, date: string): Promise<TillCheckResponse> {
    const settings = await this.prisma.staffAlertSettings.findUnique({
      where: { locationId: location.id },
      select: { tillDifferenceGrosze: true },
    });
    const threshold =
      settings?.tillDifferenceGrosze ?? DEFAULT_STAFF_ALERT_SETTINGS.tillDifferenceGrosze;
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    const from = addDays(date, -((weekday + 6) % 7));
    const days: string[] = [];
    for (let d = from; d <= date; d = addDays(d, 1)) days.push(d);
    const range = { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${date}T00:00:00Z`) };
    const [closes, cards] = await Promise.all([
      this.prisma.tillClose.findMany({ where: { locationId: location.id, date: range } }),
      this.prisma.tillCardCount.findMany({ where: { locationId: location.id, date: range } }),
    ]);
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const over = (diff: number | null) => diff !== null && Math.abs(diff) > threshold;
    const perDay = await Promise.all(
      days.map(async (d) => {
        const close = closes.find((c) => day(c.date) === d);
        const card = cards.find((c) => day(c.date) === d);
        const expectedCard = card
          ? ((await otherPaymentsOfDay(this.prisma, location, d)).find((p) => p.method === 'card')
              ?.totalGrosze ?? 0)
          : null;
        const cash = close
          ? {
              expectedGrosze: close.expectedCashGrosze,
              countedGrosze: close.countedCashGrosze,
              differenceGrosze: close.countedCashGrosze - close.expectedCashGrosze,
            }
          : { expectedGrosze: null, countedGrosze: null, differenceGrosze: null };
        const cardSide = card
          ? {
              expectedGrosze: expectedCard,
              countedGrosze: card.countedCardGrosze,
              differenceGrosze: card.countedCardGrosze - expectedCard!,
            }
          : { expectedGrosze: null, countedGrosze: null, differenceGrosze: null };
        return { date: d, cash, card: cardSide };
      }),
    );
    const today = perDay.at(-1)!;
    // The expected card of the day itself, also before the terminal was counted.
    const expectedCard =
      today.card.expectedGrosze ??
      (await otherPaymentsOfDay(this.prisma, location, date)).find((p) => p.method === 'card')
        ?.totalGrosze ??
      0;
    const sum = (pick: (d: (typeof perDay)[number]) => number | null) =>
      perDay.reduce((total, d) => total + (pick(d) ?? 0), 0);
    return {
      date,
      currency: location.currency,
      thresholdGrosze: threshold,
      cash: { ...today.cash, warning: over(today.cash.differenceGrosze) },
      card: {
        ...today.card,
        expectedGrosze: expectedCard,
        warning: over(today.card.differenceGrosze),
      },
      week: {
        from,
        to: date,
        cashDifferenceGrosze: sum((d) => d.cash.differenceGrosze),
        cardDifferenceGrosze: sum((d) => d.card.differenceGrosze),
        countedDays: perDay.filter((d) => d.cash.countedGrosze !== null).length,
        warningDays: perDay.filter(
          (d) => over(d.cash.differenceGrosze) || over(d.card.differenceGrosze),
        ).length,
      },
    };
  }
}
