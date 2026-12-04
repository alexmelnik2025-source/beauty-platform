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
  const reserved = new Set(before.filter((row) => ids.includes(row.id)).map((row) => row.legacy));
  function legacyForName(name: string) {
    for (const [key, label] of Object.entries(legacyNames)) {
      const legacy = key as keyof typeof legacyNames;
      if (label === name && !reserved.has(legacy)) {
        reserved.add(legacy);
        return legacy;
      }
    }
    return null;
  }
  for (const [position, row] of rows.entries()) {
    const saved =
      'id' in row && row.id
        ? await tx.locationDrink.update({
            where: { id: row.id, locationId },
            data: { name: row.name, position },
          })
        : await tx.locationDrink.create({
            data: {
              locationId,
              name: row.name,
              position,
              legacy: 'legacy' in row ? row.legacy : legacyForName(row.name),
            },
          });
    if (saved.legacy) projection.push(saved.legacy);
  }
  await tx.location.update({ where: { id: locationId }, data: { drinks: projection } });
}
