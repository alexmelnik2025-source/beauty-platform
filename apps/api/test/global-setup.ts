import { execSync } from 'node:child_process';

/** Migrations and TRUNCATE must never fall back to the application's DATABASE_URL. */
export function requireTestDatabaseUrl(): string {
  const value = process.env.TEST_DATABASE_URL;
  const url = value && URL.parse(value);
  if (
    !url ||
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.hostname ||
    !/^\/(?:beauty_test|beauty_ci[\w-]*)$/.test(url.pathname) ||
    url.searchParams.has('dbname') ||
    url.searchParams.has('database')
  ) {
    throw new Error(
      'Set TEST_DATABASE_URL to a PostgreSQL database named beauty_test or beauty_ci*',
    );
  }
  return value;
}

/** Brings the test database schema up to date before any test runs. */
export default function setup(): void {
  const databaseUrl = requireTestDatabaseUrl();
  execSync('pnpm exec prisma migrate deploy', {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: databaseUrl },
  });
}
