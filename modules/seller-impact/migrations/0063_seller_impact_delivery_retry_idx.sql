CREATE INDEX CONCURRENTLY IF NOT EXISTS seller_impact_delivery_retry_idx ON seller_impact_deliveries (retry_at, id) WHERE status = 'failed';
