type Visit = { id: string; startAt: string; endAt: string };
export type HoursWarning = { confirmHours: string; affectedVisits?: Visit[] };
export type HoursQuestion = { visits?: Visit[]; answer: (yes: boolean) => void };

/** No list or count is provided for someone without access to the visits. */
export function hoursWarning(data: unknown): HoursWarning | undefined {
  const warning = data as (Partial<HoursWarning> & { affectedCount?: number }) | null;
  if (typeof warning?.confirmHours !== 'string' || !/^[a-f0-9]{64}$/.test(warning.confirmHours))
    return;
  const { confirmHours, affectedVisits, affectedCount } = warning;
  if (affectedVisits === undefined && affectedCount === undefined) return { confirmHours };
  if (
    !Array.isArray(affectedVisits) ||
    !affectedVisits.length ||
    affectedVisits.length !== affectedCount ||
    !affectedVisits.every(
      (v) => typeof v?.id === 'string' && v.id && Date.parse(v.startAt) < Date.parse(v.endAt),
    )
  )
    return;
  return { confirmHours, affectedVisits };
}

/** Keep the exact edit while the dialog is open. A fresh conflict needs a fresh decision. */
export async function saveHours(
  write: (...confirmation: [] | [string]) => Promise<void | false>,
  show: (question: HoursQuestion | null) => void,
): Promise<boolean> {
  let confirmation: [] | [string] = [];
  for (;;) {
    try {
      return (await write(...confirmation)) !== false;
    } catch (error) {
      const conflict = error as {
        status?: number;
        code?: string;
        hoursWarning?: HoursWarning;
      } | null;
      if (
        conflict?.status !== 409 ||
        conflict.code !== 'APPOINTMENTS_IN_THE_WAY' ||
        !conflict.hoursWarning
      )
        throw error;
      const { confirmHours, affectedVisits } = conflict.hoursWarning;
      const accepted = await new Promise<boolean>((answer) =>
        show({ visits: affectedVisits, answer }),
      );
      show(null);
      if (!accepted) return false;
      confirmation = [confirmHours];
    }
  }
}
