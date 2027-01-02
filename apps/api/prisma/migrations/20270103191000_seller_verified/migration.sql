-- Keep any existing grants. Only linked locations of verified sellers gain access.
UPDATE location l
SET market_verified = true
FROM seller_location sl
JOIN seller s ON s.id = sl.seller_id
WHERE l.id = sl.location_id AND s.status = 'verified' AND NOT l.market_verified;

-- In the original ORDER BY, unqualified id meant the request ID, not the event ID.
-- Prefer a final decision even when it and the submission share a timestamp.
CREATE OR REPLACE VIEW catalog_request AS
SELECT DISTINCT ON (entity_id) entity_id AS id, created_at, actor_user_id,
       metadata->>'locationId' AS location_id, metadata->>'ean' AS ean,
       metadata->>'status' AS status, metadata->>'reason' AS reason,
       metadata->'evidence' AS evidence
FROM audit_log AS event
WHERE action = 'catalog.review'
ORDER BY entity_id, (metadata->>'status' = 'pending'), event.id DESC;
