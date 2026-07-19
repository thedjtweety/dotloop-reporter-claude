/**
 * Seeds a local dev test account (Supabase auth user + tenant + user row + demo loops)
 * so authenticated views have real data to render without going through live signup.
 *
 * Idempotent: safe to run repeatedly. Skips creation for anything that already exists.
 *
 * Usage:
 *   TEST_ACCOUNT_PASSWORD=<password> npx tsx scripts/seed-test-user.ts
 *
 * If TEST_ACCOUNT_PASSWORD is not set, a strong random password is generated and
 * printed once — save it to .env as TEST_ACCOUNT_PASSWORD so future runs are
 * deterministic (idempotency checks are by email, not password).
 *
 * DELETE BEFORE PRODUCTION LAUNCH — see CLAUDE.md "Local dev test account" section.
 */
import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { generateDemoData } from '../client/src/lib/demoGenerator';
import type { DotloopRecord } from '../client/src/lib/csvParser';

const TEST_EMAIL = process.env.TEST_ACCOUNT_EMAIL || 'test-dev@dotloopreport.local';
const TEST_PASSWORD = process.env.TEST_ACCOUNT_PASSWORD || randomBytes(18).toString('base64url');
const TENANT_NAME = '__TEST_ACCOUNT__ Dotloop Reporter Dev Tenant';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_KEY in .env — cannot seed.');
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function mapRecordToLoop(record: DotloopRecord, tenantId: string) {
  const agentNames = (record.agents || '').split(',').map(a => a.trim()).filter(Boolean);
  const now = new Date().toISOString();
  return {
    tenant_id: tenantId,
    dotloop_loop_id: record.loopId || randomUUID(),
    loop_name: record.loopName || record.address || 'Untitled Loop',
    loop_status: record.loopStatus || '',
    address: record.address || '',
    city: record.city || '',
    state: record.state || '',
    property_type: record.propertyType || '',
    listing_agent: agentNames[0] || null,
    buying_agent: agentNames[1] || null,
    listing_price: record.price || 0,
    sale_price: record.salePrice || 0,
    commission_rate: record.commissionRate || 0,
    total_commission: record.commissionTotal || 0,
    closing_date: record.closingDate || null,
    listing_date: record.listingDate || null,
    created_at_dotloop: record.createdDate || now,
    updated_at: now,
  };
}

async function main() {
  console.log(`Supabase project: ${SUPABASE_URL}`);
  console.log(`Seeding test account: ${TEST_EMAIL}`);

  // 1. Check for an existing `users` row by email — the fast idempotency check.
  const { data: existingUserRow } = await admin
    .from('users')
    .select('id, tenant_id')
    .eq('email', TEST_EMAIL)
    .maybeSingle();

  let userId: string;
  let tenantId: string;

  if (existingUserRow) {
    userId = existingUserRow.id;
    tenantId = existingUserRow.tenant_id;
    console.log(`users row already exists (id=${userId}, tenant_id=${tenantId}) — skipping auth/tenant/user creation.`);
  } else {
    // 2. Check Supabase Auth for a pre-existing auth user with this email
    //    (covers a prior partial run that created the auth user but not the DB rows).
    let authUserId: string | null = null;
    let page = 1;
    while (authUserId === null) {
      const { data: listData, error: listError } = await admin.auth.admin.listUsers({ page, perPage: 200 });
      if (listError) throw listError;
      const match = listData.users.find(u => u.email === TEST_EMAIL);
      if (match) authUserId = match.id;
      if (listData.users.length < 200) break;
      page += 1;
    }

    if (authUserId) {
      console.log(`Auth user already exists (id=${authUserId}) — reusing, no password change.`);
      userId = authUserId;
    } else {
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email: TEST_EMAIL,
        password: TEST_PASSWORD,
        email_confirm: true,
        user_metadata: { test_account: true },
      });
      if (createError || !created.user) {
        throw createError || new Error('createUser returned no user');
      }
      userId = created.user.id;
      console.log(`Created auth user (id=${userId}).`);
      console.log(`\n  TEST ACCOUNT PASSWORD (save this to .env as TEST_ACCOUNT_PASSWORD): ${TEST_PASSWORD}\n`);
    }

    // 3. Create tenant row (mirrors POST /api/auth/setup-tenant)
    tenantId = randomUUID();
    const now = new Date().toISOString();
    const { error: tenantError } = await admin.from('tenants').insert({
      id: tenantId,
      name: TENANT_NAME,
      plan: 'trial',
      created_at: now,
      updated_at: now,
    });
    if (tenantError) throw tenantError;
    console.log(`Created tenant row (id=${tenantId}, name="${TENANT_NAME}").`);

    // 4. Create users row
    const { error: userError } = await admin.from('users').insert({
      id: userId,
      tenant_id: tenantId,
      email: TEST_EMAIL,
      role: 'admin',
      created_at: now,
      updated_at: now,
    });
    if (userError) throw userError;
    console.log(`Created users row (id=${userId}, tenant_id=${tenantId}).`);

    // Best-effort audit log entry, matching setup-tenant's pattern.
    await admin.from('audit_log').insert({
      tenant_id: tenantId,
      action: 'tenant_created',
      resource_type: 'tenant',
      resource_id: tenantId,
      details: { email: TEST_EMAIL, brokerageName: TENANT_NAME, seededBy: 'scripts/seed-test-user.ts' },
      created_at: now,
    });
  }

  // 5. Seed demo loops for this tenant, if none exist yet.
  const { count: existingLoopCount, error: countError } = await admin
    .from('loops')
    .select('*', { count: 'exact', head: true })
    .eq('tenant_id', tenantId);

  if (countError && countError.code !== '42P01') throw countError;

  if (existingLoopCount && existingLoopCount > 0) {
    console.log(`Tenant already has ${existingLoopCount} loops — skipping demo data seed.`);
  } else {
    const { data: demoRecords } = generateDemoData({ complexity: 'small', seed: 42 });
    const loopRows = demoRecords.map(r => mapRecordToLoop(r, tenantId));
    const { error: insertError } = await admin.from('loops').insert(loopRows);
    if (insertError) throw insertError;
    console.log(`Seeded ${loopRows.length} demo loop records for tenant ${tenantId}.`);
  }

  console.log('\nDone. Log in with:');
  console.log(`  email:    ${TEST_EMAIL}`);
  console.log(`  password: ${process.env.TEST_ACCOUNT_PASSWORD ? '(see TEST_ACCOUNT_PASSWORD in .env)' : '(see printed value above — first run only)'}`);
}

main().catch(err => {
  console.error('Seed script failed:', err);
  process.exit(1);
});
