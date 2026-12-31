import { execSync } from 'node:child_process';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import setup from './global-setup';
import { createTestApp, resetState, type TestContext } from './helpers';

// Only intercept setup calls inside this suite. Vitest migrated the real test DB before it ran.
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  execSync: vi.fn(),
}));

describe('I003: test database safety', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.app.close());
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it.each([
    undefined,
    '',
    'invalid',
    'https://localhost/beauty_test',
    'postgresql://localhost/',
    'postgresql://localhost/beauty',
    'postgresql://beauty_test@localhost/beauty?schema=beauty_test',
    'postgresql://localhost/beauty_test_backup',
    'postgresql://localhost/beauty_ci/other',
    'postgresql://localhost/beauty_test?dbname=beauty',
  ])('refuses migrations for TEST_DATABASE_URL=%s', (url) => {
    vi.stubEnv('TEST_DATABASE_URL', url);
    expect(setup).toThrow(/TEST_DATABASE_URL/);
    expect(execSync).not.toHaveBeenCalled();
  });

  it.each(['beauty_test', 'beauty_ci', 'beauty_ci_2', 'beauty_ci3'])(
    'migrates only the explicit database %s',
    (name) => {
      const url = `postgresql://localhost:5432/${name}?schema=public`;
      vi.stubEnv('DATABASE_URL', 'postgresql://localhost/beauty');
      vi.stubEnv('TEST_DATABASE_URL', url);
      setup();
      expect(execSync).toHaveBeenCalledWith(
        'pnpm exec prisma migrate deploy',
        expect.objectContaining({ env: expect.objectContaining({ DATABASE_URL: url }) }),
      );
    },
  );

  it.each([undefined, 'postgresql://localhost/beauty', 'postgresql://other/beauty_test'])(
    'refuses cleanup when the explicit URL is missing, unsafe or changed (%s)',
    async (url) => {
      const execute = vi.spyOn(ctx.prisma, '$executeRawUnsafe').mockResolvedValue(0);
      vi.stubEnv('TEST_DATABASE_URL', url);
      await expect(resetState(ctx)).rejects.toThrow(/TEST_DATABASE_URL/);
      expect(execute).not.toHaveBeenCalled();
    },
  );
});
