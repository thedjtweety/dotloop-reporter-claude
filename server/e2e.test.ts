import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { appRouter } from './routers';
import { getSupabaseAdmin } from './lib/supabase';
import type { TrpcContext } from './_core/context';

describe('E2E: Complete User Workflows', () => {
  const supabase = getSupabaseAdmin();
  const tenant1Id = randomUUID();
  const tenant2Id = randomUUID();
  let user1: NonNullable<TrpcContext['user']>;
  let user2: NonNullable<TrpcContext['user']>;

  function callerFor(user: NonNullable<TrpcContext['user']>) {
    return appRouter.createCaller({ user, req: {} as any, res: {} as any });
  }

  beforeAll(async () => {
    const now = new Date().toISOString();
    await supabase.from('tenants').insert([
      { id: tenant1Id, name: 'E2E Test Tenant 1', plan: 'trial', created_at: now, updated_at: now },
      { id: tenant2Id, name: 'E2E Test Tenant 2', plan: 'trial', created_at: now, updated_at: now },
    ]);

    const { data: auth1 } = await supabase.auth.admin.createUser({ email: `e2e1-${tenant1Id}@test.local`, email_confirm: true });
    const { data: auth2 } = await supabase.auth.admin.createUser({ email: `e2e2-${tenant2Id}@test.local`, email_confirm: true });
    if (!auth1.user || !auth2.user) throw new Error('Failed to create test auth users');

    user1 = { id: auth1.user.id, tenantId: tenant1Id, email: auth1.user.email!, role: 'admin', name: 'E2E User 1' };
    user2 = { id: auth2.user.id, tenantId: tenant2Id, email: auth2.user.email!, role: 'admin', name: 'E2E User 2' };

    await supabase.from('users').insert([
      { id: user1.id, tenant_id: tenant1Id, email: user1.email, role: 'admin', created_at: now, updated_at: now },
      { id: user2.id, tenant_id: tenant2Id, email: user2.email, role: 'admin', created_at: now, updated_at: now },
    ]);
  });

  afterAll(async () => {
    for (const tenantId of [tenant1Id, tenant2Id]) {
      await supabase.from('loops').delete().eq('tenant_id', tenantId);
      await supabase.from('uploads').delete().eq('tenant_id', tenantId);
      await supabase.from('agent_assignments').delete().eq('tenant_id', tenantId);
      await supabase.from('commission_plans').delete().eq('tenant_id', tenantId);
      await supabase.from('audit_log').delete().eq('tenant_id', tenantId);
      await supabase.from('users').delete().eq('tenant_id', tenantId);
      await supabase.from('tenants').delete().eq('id', tenantId);
    }
    await supabase.auth.admin.deleteUser(user1.id);
    await supabase.auth.admin.deleteUser(user2.id);
  });

  it('E2E: CSV Upload → transactions stored → retrievable', async () => {
    const caller = callerFor(user1);

    const transactionData = Array.from({ length: 10 }, (_, i) => ({
      loopId: `LOOP-${i}`,
      loopName: `Deal ${i}`,
      loopStatus: i % 2 === 0 ? 'Closed' : 'Active',
      price: 300000 + i * 10000,
      salePrice: 320000 + i * 10000,
      commissionRate: 5,
      commissionTotal: (320000 + i * 10000) * 0.05,
      closingDate: new Date().toISOString().slice(0, 10),
      address: `${i} Main St`,
      city: 'Denver',
      state: 'CO',
    }));

    const uploadResult = await caller.uploads.create({ fileName: 'test-e2e.csv', transactions: transactionData });
    expect(uploadResult.uploadId).toBeTypeOf('string');
    expect(uploadResult.recordCount).toBe(10);

    const createdTx = await caller.uploads.getTransactions({ uploadId: uploadResult.uploadId });
    expect(createdTx.length).toBe(10);
    expect(createdTx.some((t) => t.loopName === 'Deal 0')).toBe(true);

    const totalCommission = transactionData.reduce((sum, tx) => sum + tx.commissionTotal, 0);
    expect(totalCommission).toBeGreaterThan(0);

    const uploadList = await caller.uploads.list();
    const uploadRecord = uploadList.find((u: any) => u.id === uploadResult.uploadId);
    expect(uploadRecord?.record_count).toBe(10);
    expect(uploadRecord?.status).toBe('success');
  });

  it('E2E: Commission Plan → Agent Assignment → Calculation', async () => {
    const caller = callerFor(user1);

    const planResult = await caller.commission.createPlan({
      name: 'Test Plan',
      type: 'flat',
      basePercentage: 50,
    });
    expect(planResult.success).toBe(true);

    const assignResult = await caller.commission.assignAgent({
      agentName: 'Test Agent',
      planId: planResult.planId as string,
    });
    expect(assignResult.success).toBe(true);

    const plans = await caller.commission.getPlans();
    expect(plans.some((p: any) => p.name === 'Test Plan')).toBe(true);

    const calc = await caller.commission.calculateCommission({ price: 400000, planId: planResult.planId as string });
    expect(calc.totalCommission).toBeGreaterThan(0);
  });

  it('E2E: Data Filtering & Drill-Down', async () => {
    const { data: closedDeals } = await supabase
      .from('loops')
      .select('*')
      .eq('tenant_id', tenant1Id)
      .eq('loop_status', 'Closed')
      .limit(100);
    expect((closedDeals ?? []).length).toBeGreaterThan(0);

    const { data: coDeals } = await supabase
      .from('loops')
      .select('*')
      .eq('tenant_id', tenant1Id)
      .eq('state', 'CO')
      .limit(100);
    expect((coDeals ?? []).length).toBeGreaterThan(0);
  });

  it('E2E: Multi-Tenant Isolation', async () => {
    // tenant2 has no uploads — should never see tenant1's data via its own caller
    const tenant2Uploads = await callerFor(user2).uploads.list();
    expect(tenant2Uploads).toHaveLength(0);

    const tenant1Uploads = await callerFor(user1).uploads.list();
    expect(tenant1Uploads.length).toBeGreaterThan(0);
  });

  it('E2E: Audit Logging', async () => {
    const stats = await callerFor(user1).auditLogs.getStats();
    expect(stats.total).toBeGreaterThanOrEqual(0);
  });

  it('E2E: Performance - Large Dataset', async () => {
    const startTime = Date.now();

    const { data: largeQuery } = await supabase.from('loops').select('*').limit(1000);

    const duration = Date.now() - startTime;

    expect(duration).toBeLessThan(5000);
    expect(Array.isArray(largeQuery)).toBe(true);
  });
});
