CREATE INDEX CONCURRENTLY IF NOT EXISTS seller_impact_priority_idx ON seller_impact_assessments (priority DESC, created_at DESC, id DESC) WHERE review_status <> 'rejected';
