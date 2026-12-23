import { execFileSync } from 'node:child_process';

// The checkout scenarios start after the independent review tested in the API suite.
export function seedApprovedCosmetic(productId: string) {
  const url = (process.env.DATABASE_URL ?? '').split('?')[0]!;
  if (!new URL(url).pathname.endsWith('_e2e')) throw new Error('Use an isolated e2e database');
  execFileSync('psql', [url, '-X', '-v', 'ON_ERROR_STOP=1', '-v', 'product=' + productId], {
    input: `
      BEGIN;
      INSERT INTO lot (id, variant_id, manufacturer, code, pao_months)
        SELECT gen_random_uuid(), variant_id, 'Lab', legacy_product_id::text, 6
        FROM seller_offer WHERE legacy_product_id = :'product'
        RETURNING id AS lot_id \\gset
      UPDATE stock_balance SET quantity = 0 WHERE product_id = :'product' AND lot_id IS NULL;
      INSERT INTO stock_balance (id, product_id, warehouse_id, lot_id, quantity)
        SELECT gen_random_uuid(), id, location_id, :'lot_id', stock_quantity FROM product WHERE id = :'product';
      INSERT INTO cosmetic_compliance (id,product_id,seller_id,lot_id,country_code,settings_version,
        dossier,barcode,variant_label,card_updated_at,submitted_by,status,reviewed_by,reviewed_at,label_checked,valid_until)
      SELECT gen_random_uuid(),p.id,o.seller_id,:'lot_id',p.country,s.version,
        '{"formulaVersion":"1","inci":"Aqua","responsiblePersonEU":"Lab, Warszawa",
          "cpnp":{"applicable":true,"reference":"test"},"labelVersion":"1","physicalLabelEvidence":"photo",
          "packagingLanguages":["pl"],"mandatory":{"language":"pl","purpose":"Pielęgnacja","nominalContent":"50 ml",
          "instructions":"Wmasować","warnings":"Unikać oczu","durability":"6 miesięcy po otwarciu"},
          "documents":["document"],"packaging":"Słoik","epr":"test","transportRestrictions":"Brak"}',
        p.barcode,p.variant_label,c.updated_at,sp.accepted_by,'approved',gen_random_uuid(),now(),true,now()+interval '1 day'
      FROM product p JOIN seller_offer o ON o.legacy_product_id=p.id
      JOIN seller_profile sp ON sp.seller_id=o.seller_id
      JOIN catalog_product c ON c.id=p.catalog_product_id
      JOIN country_settings s ON s.country_code=p.country AND s.valid_from<=now() AND (s.valid_to IS NULL OR s.valid_to>now())
      WHERE p.id=:'product';
      COMMIT;
    `,
  });
}
