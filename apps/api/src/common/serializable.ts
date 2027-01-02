import { setTimeout as sleep } from 'node:timers/promises';
import type { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

/** How many times the work is tried while others write the same data at the same moment. */
const ATTEMPTS = 8;

/**
 * Someone else wrote the same row (P2002) or data this transaction had read (P2034; when
 * PostgreSQL says so only at COMMIT, Prisma passes on the driver's own error without a code, and a
 * raw query such as a row lock has it inside P2010).
 * In every one of these cases PostgreSQL has rolled the whole transaction back. A lost connection
 * is not among them: nobody knows then whether the work was committed.
 */
export const isWriteConflict = (error: unknown): boolean => {
  const { code, cause, meta } = (error ?? {}) as {
    code?: string;
    cause?: { kind?: string };
    meta?: { driverAdapterError?: { cause?: { kind?: string } } };
  };
  const kind = (cause ?? meta?.driverAdapterError?.cause)?.kind;
  return code === 'P2002' || code === 'P2034' || kind === 'TransactionWriteConflict';
};

/**
 * The work as if nobody else worked at the same time. On a conflict nothing of it stays and all of
 * it runs again from its first read, so it must write only through `tx` (no mail, no HTTP).
 */
export const serializable = <T>(
  prisma: PrismaService,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> =>
  again(() => prisma.$transaction(work, { isolationLevel: 'Serializable' }), isWriteConflict);

/**
 * Ordinary work that takes its locks in another order than somebody else (a payment with a gift
 * card while the client deletes their account): PostgreSQL stops one of the two, which then runs
 * again from its first read. The same rule as above: write only through `tx`.
 */
export const retryDeadlock = <T>(
  prisma: PrismaService,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> =>
  again(
    () => prisma.$transaction(work),
    // A taken unique value is an answer here, not a collision of two readers.
    (error) => isWriteConflict(error) && (error as { code?: string }).code !== 'P2002',
  );

async function again<T>(run: () => Promise<T>, retried: (error: unknown) => boolean): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= ATTEMPTS || !retried(error)) throw error;
      // The pause is random, so that the same two do not meet again.
      await sleep(Math.random() * 10 * 2 ** attempt);
    }
  }
}
