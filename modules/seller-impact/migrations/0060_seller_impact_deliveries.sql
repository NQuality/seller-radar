CREATE TABLE seller_impact_deliveries (
  id bigserial PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('urgent', 'daily')),
  subject_key text NOT NULL,
  fingerprint text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('test', 'live')),
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'unknown', 'skipped')),
  attempts integer NOT NULL DEFAULT 0,
  response text,
  retry_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, fingerprint, mode)
);
