/**
 * Create teams table via Supabase Management API
 * Run: npx tsx scripts/create-teams-table-api.ts
 */
import 'dotenv/config';

const PROJECT_REF = 'doiiywpqkdvaxevvuerb';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY!;

if (!SERVICE_KEY) {
  console.error('SUPABASE_SERVICE_KEY must be set');
  process.exit(1);
}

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
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='teams' AND policyname='teams_tenant_isolation') THEN
    EXECUTE $p$CREATE POLICY teams_tenant_isolation ON public.teams USING (tenant_id::text = (current_setting('request.jwt.claims', true)::json->>'sub'))$p$;
  END IF;
END $$;
`;

async function run() {
  const res = await fetch(
    `https://api.supabase.com/v1/projects/${PROJECT_REF}/database/query`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${SERVICE_KEY}`,
      },
      body: JSON.stringify({ query: SQL }),
    }
  );

  const text = await res.text();
  if (!res.ok) {
    console.error('Management API failed:', res.status, text);
    process.exit(1);
  }

  console.log('✓ teams table created:', text);
}

run().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
