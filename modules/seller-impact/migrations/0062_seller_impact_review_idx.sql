CREATE INDEX CONCURRENTLY IF NOT EXISTS seller_impact_review_idx ON seller_impact_assessments (review_status, updated_at DESC, id DESC);
