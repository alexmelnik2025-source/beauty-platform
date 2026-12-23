import { execFileSync } from 'node:child_process';

// Real Market scenarios need a seller approved by the platform and a separate country grant.
export function seedVerifiedSeller(locationId: string) {
  const url = (process.env.DATABASE_URL ?? '').split('?')[0]!;
  if (!new URL(url).pathname.endsWith('_e2e')) throw new Error('Use an isolated e2e database');
  execFileSync('psql', [url, '-X', '-v', 'ON_ERROR_STOP=1', '-v', 'location=' + locationId], {
    input: `
      WITH shop AS (
        INSERT INTO seller (id, organization_id, name, status, updated_at)
        SELECT gen_random_uuid(), organization_id, name, 'verified', now()
        FROM location WHERE id = :'location'
        RETURNING *
      ), link AS (
        INSERT INTO seller_location (organization_id, seller_id, location_id)
        SELECT organization_id, id, :'location' FROM shop
      ), permission AS (
        INSERT INTO seller_country (seller_id, country_code)
        SELECT shop.id, l.country FROM shop JOIN location l ON l.id = :'location'
      )
      INSERT INTO seller_profile (seller_id, seller_type, legal_name, registration_number,
        registration_country, legal_address, tax_status, representative, contact_email,
        contact_phone, return_country, return_address, agreement_version, accepted_by, accepted_at)
      SELECT shop.id, 'salon', shop.name, '12345', l.country, l.address_line, 'exempt',
        'Anna Nowak', 'seller@example.com', '+48500123456', l.country, l.address_line, '1', m.user_id, now()
      FROM shop JOIN location l ON l.id = :'location'
      JOIN membership m ON m.organization_id = shop.organization_id AND m.role = 'owner' LIMIT 1;
    `,
  });
}
