import { randomUUID } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { addDays, isoWeekday, localToday, zonedToInstant } from '../../dist/scheduling/time.js';
import { barbers, products, services, terms } from './catalog.mjs';

const timezone = 'Europe/Warsaw';
const days = [1, 2, 3, 4, 5, 6, 7];
const starts = [600, 660, 710, 805, 870, 960];
const serviceOrder = [0, 1, 2, 0, 3, 4];
const clientEmails = Array.from(
  { length: 96 },
  (_, i) => 'klient-' + String(i + 1).padStart(2, '0') + '@example.invalid',
);
const names = ['Adam', 'Jan', 'Marek', 'Nina', 'Lena', 'Ola', 'Emil', 'Kamil'];

async function createSalon(tx, organizationId, slug, email, today) {
  const owner = await tx.user.create({
    data: {
      email,
      name: 'Demo GESTALT',
      emailVerifiedAt: new Date(),
      passwordHash: await hash(randomUUID()),
    },
  });
  const name = 'GESTALT BARBERSHOP';
  await tx.organization.create({
    data: {
      id: organizationId,
      name,
      memberships: { create: { userId: owner.id, role: 'owner' } },
    },
  });
  const location = await tx.location.create({
    data: {
      country: 'PL',
      organizationId,
      slug,
      name,
      city: 'Warszawa',
      addressLine: 'ul. Łopuszańska 57/U1',
      postalCode: '02-232',
      timezone,
      slotStepMinutes: 5,
      onlineBookingEnabled: true,
      description: 'Lokalna kopia demonstracyjna.',
      bookingTerms: 'Rezerwacja demonstracyjna w lokalnej kopii salonu.',
      privacyPolicy: 'Lokalna kopia testowa. Wpisuj wyłącznie fikcyjne dane.',
      reminderDaysBefore: 0,
      reminderHoursBefore: 0,
    },
  });
  const serviceRows = await Promise.all(
    services.map((service, sortOrder) =>
      tx.service.create({
        data: { locationId: location.id, name: service.name, sortOrder, ...terms(service, 0) },
      }),
    ),
  );
  for (const [index, displayName] of barbers.entries()) {
    await tx.staffMember.create({
      data: {
        locationId: location.id,
        displayName,
        sortOrder: index,
        specialties: ['barber'],
        services: {
          create: serviceRows.map((row, i) => ({
            serviceId: row.id,
            ...terms(services[i], index),
          })),
        },
        workingHours: {
          create: days.map((weekday) => ({ weekday, startMinute: 600, endMinute: 1080 })),
        },
      },
    });
  }
  for (const [sortOrder, [productName, priceGrosze, stockQuantity]] of products.entries()) {
    await tx.product.create({
      data: {
        locationId: location.id,
        country: location.country,
        currency: location.currency,
        name: productName,
        priceGrosze,
        stockQuantity,
        sortOrder,
        inSalonShop: true,
        stockMovements: {
          create: {
            kind: 'delivery',
            change: stockQuantity,
            quantityAfter: stockQuantity,
            createdAt: new Date(zonedToInstant(addDays(today, -2), 600, timezone)),
            createdByUserId: owner.id,
          },
        },
      },
    });
  }
  await tx.customer.createMany({
    data: clientEmails.map((email, i) => ({
      organizationId,
      name: names[i % names.length] + ' Demo ' + (i + 1),
      phone: '+120255501' + String(i).padStart(2, '0'),
      email,
    })),
  });
  return location;
}

async function seedDay(tx, salon, date, now) {
  const { location, staff, menu, stock, customers, ownerId } = salon;
  const note = 'Demo GESTALT · ' + date;
  if (await tx.appointment.findFirst({ where: { locationId: location.id, note } })) return;
  const weekday = isoWeekday(date);
  for (const [s, barber] of staff.entries()) {
    for (const [slot, minute] of starts.entries()) {
      const serviceIndex = serviceOrder[slot];
      const { priceGrosze, durationMinutes } = terms(services[serviceIndex], s);
      const startAt = new Date(zonedToInstant(date, minute, timezone));
      const endAt = new Date(+startAt + durationMinutes * 60_000);
      const customer = customers[(weekday * 13 + s * starts.length + slot) % customers.length];
      const data = {
        locationId: location.id,
        staffId: barber.id,
        serviceId: menu[serviceIndex].id,
        customerId: customer.id,
        startAt,
        endAt,
        blockedUntil: endAt,
        durationMinutes,
        bufferMinutes: 0,
        priceGrosze,
        source: 'manual',
        createdByUserId: ownerId,
        note,
      };
      const finished = +endAt <= now;
      const noShow = finished && s === 0 && slot === 1;
      const paid = finished && !noShow && slot !== 4;
      const status = finished ? (noShow ? 'no_show' : 'completed') : 'confirmed';
      const bookedAt = new Date(Math.min(now, +startAt - 2 * 86_400_000));
      const staffEvent = { actor: 'staff', actorUserId: ownerId };
      const events = [{ ...staffEvent, type: 'created', createdAt: bookedAt }];
      if (finished) events.push({ ...staffEvent, type: status, createdAt: endAt });
      const paymentMethod = ['cash', 'card', 'blik'][(s + slot) % 3];
      if (paid)
        events.push({
          ...staffEvent,
          type: 'paid',
          data: { method: paymentMethod },
          createdAt: endAt,
        });
      const visit = await tx.appointment.create({
        data: {
          ...data,
          status,
          createdAt: bookedAt,
          events: { create: events },
          ...(paid && {
            paidAt: endAt,
            paidByUserId: ownerId,
            paymentMethod,
          }),
        },
      });
      // Two cancellations per calendar week. The released times were subsequently rebooked.
      if ((weekday === 2 || weekday === 5) && s === 0 && slot === 0) {
        await tx.appointment.create({
          data: {
            ...data,
            customerId: customers[(weekday + 80) % customers.length].id,
            status: 'cancelled',
            cancelledBy: 'customer',
            createdAt: bookedAt,
            cancelledAt: new Date(Math.min(now, +startAt - 86_400_000)),
          },
        });
      }
      if (slot !== 2) continue;
      const item = stock[(weekday + s) % stock.length];
      const line = {
        locationId: location.id,
        appointmentId: visit.id,
        productId: item.id,
        name: item.name,
        quantity: 1,
        unitPriceGrosze: item.priceGrosze,
      };
      if (!finished) {
        await tx.productReservation.create({ data: line });
      } else {
        const updated = await tx.product.update({
          where: { id: item.id },
          data: { stockQuantity: { decrement: 1 } },
        });
        await tx.productSale.create({
          data: {
            ...line,
            country: item.country,
            currency: item.currency,
            marketSource: 'product',
            stockTaken: true,
            createdByUserId: ownerId,
            createdAt: endAt,
          },
        });
        await tx.stockMovement.create({
          data: {
            productId: item.id,
            kind: 'sale',
            change: -1,
            quantityAfter: updated.stockQuantity,
            createdByUserId: ownerId,
            createdAt: endAt,
          },
        });
      }
    }
  }
}

export async function seed(db, organizationId, slug) {
  const email = slug + '@example.invalid';
  const now = Date.now();
  const today = localToday(now, timezone);
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${slug}))`;
      let location = await tx.location.findUnique({ where: { slug } });
      if (!location) location = await createSalon(tx, organizationId, slug, email, today);
      if (location.organizationId !== organizationId)
        throw new Error('Demo slug already belongs to another salon.');
      const owner = await tx.membership.findFirstOrThrow({
        where: { organizationId, role: 'owner', user: { email } },
      });
      const where = { locationId: location.id };
      const staff = await Promise.all(
        barbers.map((displayName) =>
          tx.staffMember.findFirstOrThrow({ where: { ...where, displayName } }),
        ),
      );
      const menu = await Promise.all(
        services.map(({ name }) => tx.service.findFirstOrThrow({ where: { ...where, name } })),
      );
      for (const [sortOrder, name] of [...new Set(services.map((s) => s.category))].entries()) {
        const category = await tx.serviceCategory.upsert({
          where: { locationId_name: { ...where, name } },
          create: { ...where, name, sortOrder },
          update: {},
        });
        const ids = menu
          .filter((row, i) => services[i].category === name && !row.categoryId)
          .map((row) => row.id);
        if (ids.length)
          await tx.service.updateMany({
            where: { ...where, id: { in: ids }, categoryId: null },
            data: { categoryId: category.id, version: { increment: 1 } },
          });
      }
      const stock = await Promise.all(
        products.map(([name]) => tx.product.findFirstOrThrow({ where: { ...where, name } })),
      );
      const customers = await tx.customer.findMany({
        where: { organizationId, email: { in: clientEmails } },
        orderBy: { email: 'asc' },
      });
      if (customers.length !== clientEmails.length)
        throw new Error('Demo customers have changed; refusing to seed new visits.');
      const salon = { location, staff, menu, stock, customers, ownerId: owner.userId };
      // Yesterday guarantees examples of completed visits even before today's opening time.
      for (let offset = -1; offset <= 6; offset++)
        await seedDay(tx, salon, addDays(today, offset), now);
      return {
        slug,
        email,
        organizationId,
        locationId: location.id,
        staff,
        serviceId: menu[0].id,
        today,
      };
    },
    { timeout: 60_000 },
  );
}
