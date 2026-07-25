/**
 * Migration: create teams table
 *
 * Run once: npx tsx scripts/create-teams-table.ts
 *
 * Creates:
 *   teams (id uuid PK, tenant_id uuid NOT NULL, name text, lead_agent text,
 *          team_split_percentage numeric, created_at timestamptz, updated_at timestamptz)
 *
 * RLS: tenant-scoped (same pattern as commission_plans, agent_assignments).
 *
 * Also adds team_members junction: teams ← team_members → agent_assignments.
 * For now we keep it simple: teams table + team_id FK already on agent_assignments.
 */

import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL!;
const key = process.env.SUPABASE_SERVICE_KEY!;

if (!url || !key) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_KEY must be set');
  process.exit(1);
}

const supabase = createClient(url, key, { auth: { persistSession: false } });

async function run() {
  console.log('Creating teams table...');

  // Use raw SQL via Supabase's REST SQL endpoint
  const { error } = await supabase.rpc('exec_sql', {
    sql: `
      CREATE TABLE IF NOT EXISTS teams (
        id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id     uuid        NOT NULL,
        name          text        NOT NULL,
        lead_agent    text,
        team_split_percentage numeric(5,2) DEFAULT 0,
        created_at    timestamptz DEFAULT now(),
        updated_at    timestamptz DEFAULT now()
      );

      CREATE INDEX IF NOT EXISTS teams_tenant_id_idx ON teams (tenant_id);

      ALTER TABLE teams ENABLE ROW LEVEL SECURITY;

      DROP POLICY IF EXISTS teams_tenant_isolation ON teams;
      CREATE POLICY teams_tenant_isolation ON teams
        USING (tenant_id = (current_setting('request.jwt.claims', true)::json->>'sub')::uuid);
    `,
  });

  if (error) {
    // exec_sql RPC may not exist; fall through to direct insert test
    console.warn('exec_sql RPC not available:', error.message);
    console.log('Trying alternative: direct insert to verify table exists...');

    // Try to query the table — if it doesn't exist we'll get a specific error
    const { error: selectErr } = await supabase.from('teams').select('id').limit(1);
    if (selectErr && selectErr.code === '42P01') {
      console.error(
        '\nThe teams table does not exist and could not be created automatically.\n' +
        'Please run this SQL in the Supabase dashboard → SQL editor:\n\n' +
        'CREATE TABLE IF NOT EXISTS teams (\n' +
        '  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),\n' +
        '  tenant_id     uuid        NOT NULL,\n' +
        '  name          text        NOT NULL,\n' +
        '  lead_agent    text,\n' +
        '  team_split_percentage numeric(5,2) DEFAULT 0,\n' +
        '  created_at    timestamptz DEFAULT now(),\n' +
        '  updated_at    timestamptz DEFAULT now()\n' +
        ');\n' +
        'CREATE INDEX IF NOT EXISTS teams_tenant_id_idx ON teams (tenant_id);\n' +
        'ALTER TABLE teams ENABLE ROW LEVEL SECURITY;\n' +
        'CREATE POLICY teams_tenant_isolation ON teams\n' +
        '  USING (tenant_id = (current_setting(\'request.jwt.claims\', true)::json->>\'sub\')::uuid);\n'
      );
      process.exit(1);
    } else if (selectErr) {
      console.error('Unexpected error querying teams:', selectErr.message);
      process.exit(1);
    } else {
      console.log('✓ teams table already exists');
    }
  } else {
    console.log('✓ teams table created');
  }
}

run().catch((err) => {
  console.error('Unexpected error:', err);
  process.exit(1);
});
