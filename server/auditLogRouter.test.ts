import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { appRouter } from './routers';
import { getSupabaseAdmin } from './lib/supabase';

describe('Audit Log Router', () => {
  const supabase = getSupabaseAdmin();
  const tenantId = randomUUID();
  let adminUserId: string;
  let regularUserId: string;
  let adminUser: any;
  let regularUser: any;

  beforeAll(async () => {
    const now = new Date().toISOString();
    await supabase.from('tenants').insert({ id: tenantId, name: 'Audit Log Test Tenant', plan: 'trial', created_at: now, updated_at: now });

    // users.id is FK'd to auth.users(id) — real Supabase Auth accounts are required, not arbitrary UUIDs.
    const { data: adminAuth, error: adminAuthErr } = await supabase.auth.admin.createUser({
      email: `admin-audit-${tenantId}@test.local`, email_confirm: true,
    });
    if (adminAuthErr || !adminAuth.user) throw new Error(`Failed to create admin auth user: ${adminAuthErr?.message}`);
    const { data: regularAuth, error: regularAuthErr } = await supabase.auth.admin.createUser({
      email: `user-audit-${tenantId}@test.local`, email_confirm: true,
    });
    if (regularAuthErr || !regularAuth.user) throw new Error(`Failed to create regular auth user: ${regularAuthErr?.message}`);

    adminUserId = adminAuth.user.id;
    regularUserId = regularAuth.user.id;
    adminUser = { id: adminUserId, tenantId, email: adminAuth.user.email, role: 'admin', name: 'Test Admin Audit' };
    regularUser = { id: regularUserId, tenantId, email: regularAuth.user.email, role: 'viewer', name: 'Test User Audit' };
    const { error: usersInsertErr } = await supabase.from('users').insert([
      { id: adminUserId, tenant_id: tenantId, email: adminUser.email, role: 'admin', created_at: now, updated_at: now },
      { id: regularUserId, tenant_id: tenantId, email: regularUser.email, role: 'viewer', created_at: now, updated_at: now },
    ]);
    if (usersInsertErr) throw new Error(`Failed to insert test users: ${usersInsertErr.message}`);
  });

  afterAll(async () => {
    await supabase.from('audit_log').delete().eq('tenant_id', tenantId);
    await supabase.from('users').delete().eq('tenant_id', tenantId);
    await supabase.from('tenants').delete().eq('id', tenantId);
    if (adminUserId) await supabase.auth.admin.deleteUser(adminUserId);
    if (regularUserId) await supabase.auth.admin.deleteUser(regularUserId);
  });

  describe('create', () => {
    it('should create an audit log entry', async () => {
      const caller = appRouter.createCaller({ user: adminUser, req: {} as any, res: {} as any });

      const result = await caller.auditLogs.create({
        action: 'user_deleted',
        targetType: 'user',
        targetId: 1,
        targetName: regularUser.name,
        details: JSON.stringify({ test: true }),
        ipAddress: '127.0.0.1',
        userAgent: 'Test Agent',
      });

      expect(result.success).toBe(true);

      const { data: logs } = await supabase
        .from('audit_log')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('user_id', adminUserId)
        .limit(1);

      expect(logs?.length).toBeGreaterThan(0);
      expect(logs![0].action).toBe('user_deleted');
      expect(logs![0].resource_id).toBe('1');
    });

    it('should reject non-admin users', async () => {
      const caller = appRouter.createCaller({ user: regularUser, req: {} as any, res: {} as any });

      await expect(
        caller.auditLogs.create({
          action: 'user_deleted',
          targetType: 'user',
          targetId: 1,
        })
      ).rejects.toThrow();
    });
  });

  describe('list', () => {
    it('should list audit logs with default pagination', async () => {
      const caller = appRouter.createCaller({ user: adminUser, req: {} as any, res: {} as any });
      const result = await caller.auditLogs.list({});

      expect(result).toHaveProperty('logs');
      expect(result).toHaveProperty('total');
      expect(result).toHaveProperty('hasMore');
      expect(Array.isArray(result.logs)).toBe(true);
    });

    it('should filter by action type', async () => {
      const caller = appRouter.createCaller({ user: adminUser, req: {} as any, res: {} as any });
      const result = await caller.auditLogs.list({ action: 'user_deleted' });

      expect(result.logs.every(log => log.action === 'user_deleted')).toBe(true);
    });

    it('should filter by admin ID', async () => {
      const caller = appRouter.createCaller({ user: adminUser, req: {} as any, res: {} as any });
      const result = await caller.auditLogs.list({ adminId: adminUserId });

      expect(result.logs.every(log => log.adminId === adminUserId)).toBe(true);
    });

    it('should paginate results', async () => {
      const caller = appRouter.createCaller({ user: adminUser, req: {} as any, res: {} as any });
      // Ensure at least two entries exist for this tenant before paginating.
      await caller.auditLogs.create({ action: 'settings_changed' });

      const page1 = await caller.auditLogs.list({ limit: 1, offset: 0 });
      const page2 = await caller.auditLogs.list({ limit: 1, offset: 1 });

      if (page1.logs.length > 0 && page2.logs.length > 0) {
        expect(page1.logs[0].id).not.toBe(page2.logs[0].id);
      }
    });
  });

  describe('getStats', () => {
    it('should return audit log statistics', async () => {
      const caller = appRouter.createCaller({ user: adminUser, req: {} as any, res: {} as any });
      const stats = await caller.auditLogs.getStats();

      expect(stats).toHaveProperty('total');
      expect(stats).toHaveProperty('byAction');
      expect(stats).toHaveProperty('recentActivity');
      expect(stats).toHaveProperty('activeAdmins');
      expect(typeof stats.total).toBe('number');
      expect(Array.isArray(stats.byAction)).toBe(true);
      expect(Array.isArray(stats.activeAdmins)).toBe(true);
    });
  });

  describe('getByTarget', () => {
    it('should get audit logs for a specific target', async () => {
      const caller = appRouter.createCaller({ user: adminUser, req: {} as any, res: {} as any });
      const logs = await caller.auditLogs.getByTarget({ targetType: 'user', targetId: 1 });

      expect(Array.isArray(logs)).toBe(true);
      if (logs.length > 0) {
        expect(logs.every(log => log.targetId === '1')).toBe(true);
        expect(logs.every(log => log.targetType === 'user')).toBe(true);
      }
    });
  });
});
