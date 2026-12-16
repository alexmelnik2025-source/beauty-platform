import 'reflect-metadata';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { importCatalog } from './catalog-import';

async function main() {
  const { positionals, values } = parseArgs({
    options: {
      location: { type: 'string' },
      as: { type: 'string' },
      'dry-run': { type: 'boolean' },
    },
    allowPositionals: true,
  });
  const [file] = positionals;
  if (!file || positionals.length !== 1 || !values.location || !values.as) {
    throw new Error('catalog:import <файл> --location <slug> --as <email> [--dry-run]');
  }
  const input: unknown = JSON.parse(
    await readFile(resolve(process.env.INIT_CWD ?? process.cwd(), file), 'utf8'),
  );
  // Resolve API services without init/listen: background workers must not start, even in dry runs.
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  try {
    const dryRun = !!values['dry-run'];
    const result = await importCatalog(app, input, {
      location: values.location,
      as: values.as,
      dryRun,
    });
    for (const message of result.warnings) process.stderr.write(`Предупреждение: ${message}\n`);
    for (const message of result.skipped) process.stderr.write(`Пропущено: ${message}\n`);
    process.stdout.write(
      `${dryRun ? '[dry-run] ' : ''}Создано: ${result.created}, обновлено: ${result.updated}, пропущено: ${result.skipped.length}\n`,
    );
    if (result.skipped.length) process.exitCode = 1;
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
