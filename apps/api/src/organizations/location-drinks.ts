import { HttpStatus } from '@nestjs/common';
import { z } from 'zod';
import { AppException } from '../common/app-exception';
import type { Prisma, VisitDrink } from '../generated/prisma/client';

export const menuQuery = {
  orderBy: { position: 'asc' },
  select: { id: true, name: true, legacy: true, photo: { select: { id: true } } },
} as const;
export const locationWithMenu = { include: { drinkMenu: menuQuery } } as const;
export type MenuRow = Prisma.LocationDrinkGetPayload<typeof menuQuery>;
export const menuItemSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  photoUrl: z.string().nullable(),
});
export const menuInput = z
  .array(
    z.object({
      id: z.uuid().optional(),
      name: z.string().trim().min(1).max(30),
    }),
  )
  .max(12);
export function menuItem(row: MenuRow) {
  return {
    id: row.id,
    name: row.name,
    photoUrl: row.photo ? `/v1/public/photos/${row.photo.id}` : null,
  };
}
const legacyNames = { coffee: 'Kawa', tea: 'Herbata', water: 'Woda' } as const;
const invalid = () =>
  new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Invalid drink menu');

/** Called after the versioned location update has locked the location for this transaction. */
export async function saveDrinkMenu(
  tx: Prisma.TransactionClient,
  locationId: string,
  menu: z.infer<typeof menuInput> | undefined,
  drinks: Exclude<VisitDrink, 'none'>[] | undefined,
) {
  if (!menu && !drinks) return;
  const before = await tx.locationDrink.findMany({
    where: { locationId },
    orderBy: { position: 'asc' },
  });
  const previousLegacy = before.flatMap((row) => (row.legacy ? [row.legacy] : []));
  if (!menu && JSON.stringify(drinks) === JSON.stringify(previousLegacy)) return;
  const rows = menu ?? [
    ...drinks!.map(
      (legacy) => before.find((d) => d.legacy === legacy) ?? { name: legacyNames[legacy], legacy },
    ),
    ...before.filter((d) => !d.legacy),
  ];
  if (rows.length > 12) throw invalid();
  const ids = rows.flatMap((row) => ('id' in row && row.id ? [row.id] : []));
  if (new Set(ids).size !== ids.length || ids.some((id) => !before.some((row) => row.id === id)))
    throw invalid();
  await tx.locationDrink.deleteMany({ where: { locationId, id: { notIn: ids } } });
  const projection: VisitDrink[] = [];
  // Old clients choose by drink type. A renamed drink (Kawa -> Espresso) stays the same choice;
  // only a drink that took the name of another type gives its own one up (names were swapped).
  const links = new Map<number, VisitDrink>();
  if (menu) {
    const types = Object.entries(legacyNames) as [keyof typeof legacyNames, string][];
    for (const [position, row] of menu.entries()) {
      const legacy = before.find((d) => d.id === row.id)?.legacy;
      if (legacy && !types.some(([type, name]) => type !== legacy && name === row.name))
        links.set(position, legacy);
    }
    const linked = new Set(links.values());
    for (const [type, name] of types) {
      const position = menu.findIndex((row, i) => row.name === name && !links.has(i));
      if (!linked.has(type) && position >= 0) links.set(position, type);
    }
    // Links are unique in a salon: free them all before moving any.
    await tx.locationDrink.updateMany({
      where: { locationId, legacy: { not: null } },
      data: { legacy: null },
    });
  }
  for (const [position, row] of rows.entries()) {
    const legacy = 'legacy' in row ? row.legacy : (links.get(position) ?? null);
    const saved =
      'id' in row && row.id
        ? await tx.locationDrink.update({
            where: { id: row.id, locationId },
            data: { name: row.name, position, legacy },
          })
        : await tx.locationDrink.create({
            data: {
              locationId,
              name: row.name,
              position,
              legacy,
            },
          });
    if (saved.legacy) projection.push(saved.legacy);
  }
  await tx.location.update({ where: { id: locationId }, data: { drinks: projection } });
}
