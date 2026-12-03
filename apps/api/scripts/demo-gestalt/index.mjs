import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../dist/app.module.js';
import { configureApp } from '../../dist/app.setup.js';
import { PrismaService } from '../../dist/prisma/prisma.service.js';
import { MailService } from '../../dist/mail/mail.service.js';
import { seed } from './seed.mjs';
import { uploadPhotos } from './photos.mjs';

function checkLocalDatabase() {
  let db;
  try {
    db = new URL(process.env.DATABASE_URL);
  } catch {
    throw new Error('Set DATABASE_URL to a local PostgreSQL demo database.');
  }
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(db.hostname);
  // Only the repository's local DB and explicitly named test/demo copies.
  // pg also accepts a host/database override in the query string.
  if (
    !['development', 'test', undefined].includes(process.env.NODE_ENV) ||
    !['postgresql:', 'postgres:'].includes(db.protocol) ||
    !local ||
    !/^\/beauty(?:(?:_[a-z0-9]+)*_(?:demo|dev|test|e2e))?$/.test(db.pathname) ||
    /prod/i.test(db.pathname) ||
    [...db.searchParams].some(([key, value]) => key !== 'schema' || value !== 'public')
  ) {
    throw new Error('Refusing to seed: only local development/test PostgreSQL is supported.');
  }
}

async function main() {
  checkLocalDatabase();
  const options = process.argv.slice(2);
  if (options.some((x) => !['--offline', '--e2e'].includes(x)))
    throw new Error('Unknown demo option.');
  const isolated = options.includes('--e2e');
  const organizationId = isolated ? randomUUID() : 'cc3869e5-a5c9-4be8-8dc6-74ae0fa363d1';
  const slug = isolated ? 'gestalt-demo-' + organizationId : 'gestalt-barbershop-demo';
  // This private API instance always uses the database just checked. No workers or outbound messages.
  Object.assign(process.env, {
    NODE_ENV: 'test',
    MAIL_TRANSPORT: 'memory',
    SMS_TRANSPORT: 'memory',
    PUSH_TRANSPORT: 'memory',
    OUTBOX_POLL_MS: '0',
    JWT_ACCESS_SECRET: randomUUID(),
  });
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  try {
    configureApp(app, { docs: false });
    await app.listen(0, '127.0.0.1');
    const db = app.get(PrismaService);
    const salon = await seed(db, organizationId, slug);
    const photos = await uploadPhotos(
      db,
      await app.getUrl(),
      app.get(MailService),
      salon,
      isolated || options.includes('--offline'),
    );
    const { email, locationId, staff, serviceId, today } = salon;
    if (isolated) {
      process.stdout.write(
        JSON.stringify({
          slug,
          email,
          organizationId,
          locationId,
          staffId: staff[0].id,
          serviceId,
          today,
          photos,
        }) + '\n',
      );
    } else {
      process.stdout.write(
        [
          'GESTALT BARBERSHOP · /pl/b/' + slug,
          'Кабинет: /pl/login · вход по коду из локального Mailpit для ' + email,
          'Изображения: ' +
            Object.entries(photos)
              .map(([name, source]) => name + ' (' + source + ')')
              .join(', '),
        ].join('\n') + '\n',
      );
    }
  } finally {
    await app.close();
  }
}
main().catch((error) => {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
});
