CREATE TABLE seller_impact_private_notices (
  id bigserial PRIMARY KEY,
  title text NOT NULL,
  redacted_text text NOT NULL,
  marketplaces text[] NOT NULL DEFAULT '{}',
  content_sha256 text NOT NULL UNIQUE,
  revision integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'assessing', 'assessed', 'rejected')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
