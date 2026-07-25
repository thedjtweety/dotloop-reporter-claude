/**
 * Migration: create teams table via direct Postgres connection
 * Run once: npx tsx scripts/create-teams-table-pg.ts
 */

import 'dotenv/config';
import { Client } from 'pg';

const rawUrl = process.env.DATABASE_URL ?? '';
// Supabase session pooler (port 5432) — username must be postgres.<project-ref>
const poolerUrl = rawUrl
  .replace('db.doiiywpqkdvaxevvuerb.supabase.co:5432', 'aws-0-us-east-2.pooler.supabase.com:5432')
  .replace('postgresql://postgres:', 'postgresql://postgres.doiiywpqkdvaxevvuerb:')
  .replace(/\?.*$/, '');

const client = new Client({
  connectionString: poolerUrl,
  ssl: { rejectUnauthorized: false },
});

const SQL = `
CREATE TABLE IF NOT EXISTS public.teams (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid        NOT NULL,
  name                  text        NOT NULL,
  lead_agent            text,
  team_split_percentage numeric(5,2) NOT NULL DEFAULT 0,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS teams_tenant_id_idx ON public.teams (tenant_id);

ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'teams' AND policyname = 'teams_tenant_isolation'
  ) THEN
    EXECUTE $policy$
      CREATE POLICY teams_tenant_isolation ON public.teams
        USING (tenant_id::text = (current_setting('request.jwt.claims', true)::json->>'sub'))
    $policy$;
  END IF;
END $$;
`;

async function run() {
  await client.connect();
  console.log('Running teams table migration...');
  await client.query(SQL);
  console.log('✓ teams table ready');
  await client.end();
}

run().catch((err) => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});
