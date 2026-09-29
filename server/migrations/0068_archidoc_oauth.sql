-- Explicit manual migration; NOT applied by application startup.
-- Use a restricted application role; only the OAuth service should access this table.
BEGIN;
CREATE TABLE IF NOT EXISTS ouvro_oauth_sessions (
  id text PRIMARY KEY CHECK (length(id) = 64),
  payload text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS ouvro_oauth_sessions_expiry ON ouvro_oauth_sessions(expires_at);
REVOKE ALL ON ouvro_oauth_sessions FROM PUBLIC;
COMMIT;
-- Operational retention: periodically DELETE WHERE expires_at < now().