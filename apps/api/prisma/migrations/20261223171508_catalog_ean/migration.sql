-- Keep import decisions and their evidence in the same transaction as the import.
-- As with seller_offer_review, the platform can inspect the queue without exposing
-- one shop's submissions to another. Repeated submissions share a request ID.
CREATE INDEX catalog_events_by_entity ON audit_log (entity_id, action, id DESC)
  WHERE action LIKE 'catalog.%';

CREATE VIEW catalog_request AS
SELECT DISTINCT ON (entity_id) entity_id AS id, created_at, actor_user_id,
       metadata->>'locationId' AS location_id, metadata->>'ean' AS ean,
       metadata->>'status' AS status, metadata->>'reason' AS reason,
       metadata->'evidence' AS evidence
FROM audit_log
WHERE action = 'catalog.review'
ORDER BY entity_id, id DESC;
