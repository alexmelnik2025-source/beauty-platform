import { expect, type Locator, type Page, type Request, type Route } from '@playwright/test';
import { auditBase } from './audit-business';

export const base = '**' + auditBase;
export const date = '2026-12-15';
export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

// Keep the first response pending through both clicks. Count attempts before
// any idempotency handling in the underlying fixture can mask a duplicate.
export async function twice(control: Locator, path: string, method = 'POST') {
  const page = control.page();
  const writes: Request[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const intercept = async (route: Route) => {
    if (route.request().method() === method) {
      writes.push(route.request());
      await gate;
    }
    await route.fallback();
  };
  await page.route(path, intercept);
  try {
    await control.dblclick();
    await expect.poll(() => writes.length, { message: path }).toBe(1);
  } finally {
    release();
  }
  const response = await writes[0]!.response();
  expect(response?.ok(), path).toBe(true);
  await response!.finished();
  await page.unroute(path, intercept);
  expect(writes, path).toHaveLength(1);
  return writes[0]!;
}
