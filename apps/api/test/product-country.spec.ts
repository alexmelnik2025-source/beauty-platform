import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createTestApp, type TestContext } from './helpers';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
});

it('checks historical sources at the price date and replays the backfill without changing any amounts', async () => {
  const sql = readFileSync(
    resolve(__dirname, '../prisma/migrations/20261221011000_product_country/migration.sql'),
    'utf8',
  );
  // Shadow the tables to exercise dated legacy rows with the real migration SQL.
  await ctx.prisma.$transaction(async (tx) => {
    const run = async (script: string) => {
      for (const statement of script
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean))
        await tx.$executeRawUnsafe(statement);
    };
    await run(`
      CREATE TEMP TABLE location(id int, country char(2), currency char(3), updated_at timestamptz) ON COMMIT DROP;
      CREATE TEMP TABLE country_settings(country_code char(2), currency char(3), currency_precision int, valid_from timestamptz, valid_to timestamptz) ON COMMIT DROP;
      CREATE TEMP TABLE product(location_id int, country char(2), currency char(3), price_grosze int, compare_at_price_grosze int, purchase_price_grosze int) ON COMMIT DROP;
      CREATE TEMP TABLE appointment(id int, location_id int) ON COMMIT DROP;
      CREATE TEMP TABLE shop_order(id int, location_id int, country text, currency text, created_at timestamptz) ON COMMIT DROP;
      CREATE TEMP TABLE shop_order_item(order_id int, sale_id int, product_id int, quantity int, unit_price_grosze int) ON COMMIT DROP;
      CREATE TEMP TABLE product_sale(id int, location_id int, appointment_id int, product_id int, quantity int, unit_price_grosze int, unit_cost_grosze int, created_at timestamptz, country char(2), currency char(3), market_source sale_market_source DEFAULT 'unknown') ON COMMIT DROP;
      CREATE TEMP TABLE product_reservation(sale_id int, location_id int, appointment_id int, product_id int, quantity int, unit_price_grosze int, created_at timestamptz) ON COMMIT DROP;
      INSERT INTO location VALUES (1,'LV','EUR','2022-01-01'), (2,'LV','PLN','2020-01-01');
      INSERT INTO country_settings VALUES ('LV','EUR',2,'2021-01-01',NULL), ('PL','PLN',2,'2020-01-01','2021-01-01');
      INSERT INTO product VALUES (1,NULL,NULL,900,1200,400), (2,NULL,NULL,1000,NULL,NULL);
      INSERT INTO appointment VALUES (1,1), (2,2);
      INSERT INTO shop_order VALUES (1,1,'PL','PLN','2020-01-01'), (2,1,'PL','PLN','2021-01-01');
      INSERT INTO shop_order_item VALUES (1,1,NULL,2,900), (2,2,NULL,2,900), (1,3,NULL,2,999);
      INSERT INTO product_sale(id,location_id,appointment_id,product_id,quantity,unit_price_grosze,unit_cost_grosze,created_at) VALUES
        (1,1,NULL,NULL,2,900,400,'2020-03-01'),
        (2,1,NULL,NULL,2,900,400,'2021-01-01'),
        (3,1,NULL,NULL,2,900,400,'2020-03-01'),
        (4,1,1,1,2,900,400,'2021-12-31'),
        (5,1,1,1,2,900,400,'2022-02-01'),
        (6,2,2,2,2,900,400,'2022-02-01'),
        (7,1,1,1,2,900,400,'2022-02-01');
      INSERT INTO product_reservation VALUES (7,1,1,1,2,900,'2021-12-31');
    `);
    const backfill = sql.slice(sql.indexOf('UPDATE product p'), sql.indexOf('COMMIT;'));
    const snapshot = async () => ({
      products: await tx.$queryRaw`SELECT * FROM product ORDER BY location_id`,
      sales:
        await tx.$queryRaw`SELECT country, currency, market_source::text AS source, quantity, unit_price_grosze, unit_cost_grosze FROM product_sale ORDER BY id`,
    });
    await run(backfill);
    const first = await snapshot();
    const unknown = { country: null, currency: null, source: 'unknown' };
    expect(first.products).toEqual([
      {
        location_id: 1,
        country: 'LV',
        currency: 'EUR',
        price_grosze: 900,
        compare_at_price_grosze: 1200,
        purchase_price_grosze: 400,
      },
      {
        location_id: 2,
        country: null,
        currency: null,
        price_grosze: 1000,
        compare_at_price_grosze: null,
        purchase_price_grosze: null,
      },
    ]);
    expect(first.sales).toEqual(
      [
        { country: 'PL', currency: 'PLN', source: 'order' },
        unknown,
        unknown,
        unknown,
        { country: 'LV', currency: 'EUR', source: 'location' },
        unknown,
        unknown,
      ].map((row) => ({ ...row, quantity: 2, unit_price_grosze: 900, unit_cost_grosze: 400 })),
    );
    await run(backfill);
    expect(await snapshot()).toEqual(first);
  });
});
