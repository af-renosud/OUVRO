-- Schema review artifact for the OAuth session store; NOT a direct production
-- migration script, startup DDL, or an authorization to execute this file.
-- For Replit-managed PostgreSQL: after separate schema/staging approval, reconcile
-- this shape with the development schema and verify the resulting dev state;
-- only a separately reviewed and approved future Publish schema diff may change
-- production. Do not run this SQL against production or attach it to deployment.
-- Check the actual database target and existing schema first (including any
-- unrelated users table). shared/schema.ts currently models users, not this
-- session table; review Drizzle push/Publish diffs for accidental drops before
-- staging. For external production DBs, confirm the documented workflow instead.
-- Restrict access to the OAuth application role (review schema USAGE and only
-- SELECT/INSERT/UPDATE/DELETE on this table); no hardcoded role or broad grants.
BEGIN;
CREATE TABLE IF NOT EXISTS ouvro_oauth_sessions (
  id text PRIMARY KEY CHECK (length(id) = 64),
  payload text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS ouvro_oauth_sessions_expiry ON ouvro_oauth_sessions(expires_at);
REVOKE ALL ON ouvro_oauth_sessions FROM PUBLIC;
COMMIT;
-- Operational retention (separate approved job): periodically DELETE WHERE
-- expires_at < now(); expiry prevents reads but does not physically purge rows.