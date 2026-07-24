import 'dotenv/config';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { appRouter } from './routers';
import { getSupabaseAdmin } from './lib/supabase';

/**
 * Admin Router Test Suite
 *
 * Tests the admin dashboard functionality including:
 * - System statistics aggregation
 * - User listing with upload counts
 * - Upload activity monitoring
 * - Role management (promote/demote)
 * - User deletion with cascade
 * - Access control enforcement
 */

describe('Admin Router', () => {
  const supabase = getSupabaseAdmin();
  const tenantId = randomUUID();
  let adminUser: { id: string; tenantId: string; email: string; role: 'admin'; name: string };
  let regularUser: { id: string; tenantId: string; email: string; role: 'viewer'; name: string };
  let uploadId1: string;
  let uploadId2: string;

  function callerFor(user: any) {
    return appRouter.createCaller({ user, req: {} as any, res: {} as any });
  }

  beforeAll(async () => {
    const now = new Date().toISOString();
    await supabase.from('tenants').insert({ id: tenantId, name: 'Admin Router Test Tenant', plan: 'trial', created_at: now, updated_at: now });

    const { data: adminAuth } = await supabase.auth.admin.createUser({ email: `admin-router-${tenantId}@test.local`, email_confirm: true });
    const { data: regularAuth } = await supabase.auth.admin.createUser({ email: `user-router-${tenantId}@test.local`, email_confirm: true });
    if (!adminAuth.user || !regularAuth.user) throw new Error('Failed to create test auth users');

    adminUser = { id: adminAuth.user.id, tenantId, email: adminAuth.user.email!, role: 'admin', name: 'Admin User' };
    regularUser = { id: regularAuth.user.id, tenantId, email: regularAuth.user.email!, role: 'viewer', name: 'Regular User' };
  });

  afterAll(async () => {
    await supabase.from('loops').delete().eq('tenant_id', tenantId);
    await supabase.from('uploads').delete().eq('tenant_id', tenantId);
    await supabase.from('audit_log').delete().eq('tenant_id', tenantId);
    await supabase.from('users').delete().eq('tenant_id', tenantId);
    await supabase.from('tenants').delete().eq('id', tenantId);
    await supabase.auth.admin.deleteUser(adminUser.id);
    await supabase.auth.admin.deleteUser(regularUser.id);
  });

  beforeEach(async () => {
    // Clean up existing test data
    await supabase.from('loops').delete().eq('tenant_id', tenantId);
    await supabase.from('uploads').delete().eq('tenant_id', tenantId);
    await supabase.from('users').delete().eq('tenant_id', tenantId);

    const now = new Date().toISOString();
    await supabase.from('users').insert([
      { id: adminUser.id, tenant_id: tenantId, email: adminUser.email, name: adminUser.name, role: 'admin', created_at: now, updated_at: now },
      { id: regularUser.id, tenant_id: tenantId, email: regularUser.email, name: regularUser.name, role: 'viewer', created_at: now, updated_at: now },
    ]);

    const { data: upload1 } = await supabase.from('uploads').insert({
      tenant_id: tenantId, user_id: adminUser.id, file_name: 'admin-upload.csv', record_count: 50, status: 'success', uploaded_at: now,
    }).select('id').single();
    const { data: upload2 } = await supabase.from('uploads').insert({
      tenant_id: tenantId, user_id: regularUser.id, file_name: 'user-upload.csv', record_count: 100, status: 'success', uploaded_at: now,
    }).select('id').single();
    uploadId1 = upload1!.id;
    uploadId2 = upload2!.id;
  });

  describe('admin.getStats', () => {
    it('should return correct system statistics', async () => {
      const stats = await callerFor(adminUser).admin.getStats();

      expect(stats.users.total).toBe(2);
      expect(stats.users.admins).toBe(1);
      expect(stats.users.regular).toBe(1);
      expect(stats.uploads.total).toBe(2);
      expect(stats.uploads.totalRecords).toBe(150); // 50 + 100
    });

    it('should deny access to non-admin users', async () => {
      await expect(callerFor(regularUser).admin.getStats()).rejects.toThrow('Admin access required');
    });
  });

  describe('admin.listUsers', () => {
    it('should list all users with upload counts', async () => {
      const userList = await callerFor(adminUser).admin.listUsers({ limit: 10, offset: 0 });

      expect(userList).toHaveLength(2);

      const adminRow = userList.find((u) => u.role === 'admin');
      const regularRow = userList.find((u) => u.role === 'viewer');

      expect(adminRow?.name).toBe('Admin User');
      expect(adminRow?.uploadCount).toBe(1);

      expect(regularRow?.name).toBe('Regular User');
      expect(regularRow?.uploadCount).toBe(1);
    });

    it('should respect pagination limits', async () => {
      const userList = await callerFor(adminUser).admin.listUsers({ limit: 1, offset: 0 });
      expect(userList).toHaveLength(1);
    });

    it('should deny access to non-admin users', async () => {
      await expect(callerFor(regularUser).admin.listUsers({ limit: 10, offset: 0 })).rejects.toThrow('Admin access required');
    });
  });

  describe('admin.listAllUploads', () => {
    it('should list all uploads across all users', async () => {
      const uploadList = await callerFor(adminUser).admin.listAllUploads({ limit: 10, offset: 0 });

      expect(uploadList).toHaveLength(2);

      const adminUpload = uploadList.find((u) => u.fileName === 'admin-upload.csv');
      const userUpload = uploadList.find((u) => u.fileName === 'user-upload.csv');

      expect(adminUpload?.userName).toBe('Admin User');
      expect(adminUpload?.recordCount).toBe(50);

      expect(userUpload?.userName).toBe('Regular User');
      expect(userUpload?.recordCount).toBe(100);
    });

    it('should deny access to non-admin users', async () => {
      await expect(callerFor(regularUser).admin.listAllUploads({ limit: 10, offset: 0 })).rejects.toThrow('Admin access required');
    });
  });

  describe('admin.updateUserRole', () => {
    it('should promote a user to admin', async () => {
      const result = await callerFor(adminUser).admin.updateUserRole({ userId: regularUser.id, role: 'admin' });
      expect(result.success).toBe(true);

      const { data: updatedUser } = await supabase.from('users').select('role').eq('id', regularUser.id).single();
      expect(updatedUser?.role).toBe('admin');
    });

    it('should demote an admin to viewer', async () => {
      await callerFor(adminUser).admin.updateUserRole({ userId: regularUser.id, role: 'admin' });
      const result = await callerFor(adminUser).admin.updateUserRole({ userId: regularUser.id, role: 'viewer' });
      expect(result.success).toBe(true);

      const { data: updatedUser } = await supabase.from('users').select('role').eq('id', regularUser.id).single();
      expect(updatedUser?.role).toBe('viewer');
    });

    it('should deny access to non-admin users', async () => {
      await expect(
        callerFor(regularUser).admin.updateUserRole({ userId: adminUser.id, role: 'viewer' })
      ).rejects.toThrow('Admin access required');
    });
  });

  describe('admin.deleteUser', () => {
    it('should delete a user and their uploads', async () => {
      const result = await callerFor(adminUser).admin.deleteUser({ userId: regularUser.id });
      expect(result.success).toBe(true);

      const { data: deletedUser } = await supabase.from('users').select('id').eq('id', regularUser.id).maybeSingle();
      expect(deletedUser).toBeNull();

      const { data: deletedUploads } = await supabase.from('uploads').select('id').eq('user_id', regularUser.id);
      expect(deletedUploads).toHaveLength(0);
    });

    it('should prevent self-deletion', async () => {
      await expect(
        callerFor(adminUser).admin.deleteUser({ userId: adminUser.id })
      ).rejects.toThrow('Cannot delete your own account');
    });

    it('should deny access to non-admin users', async () => {
      await expect(callerFor(regularUser).admin.deleteUser({ userId: adminUser.id })).rejects.toThrow('Admin access required');
    });
  });

  describe('Tenant Isolation', () => {
    it('should ensure admins can see all users data', async () => {
      const uploadList = await callerFor(adminUser).admin.listAllUploads({ limit: 10, offset: 0 });

      expect(uploadList).toHaveLength(2);
      const userIds = uploadList.map((u) => u.userId);
      expect(userIds).toContain(adminUser.id);
      expect(userIds).toContain(regularUser.id);
    });

    it('should prevent regular users from accessing admin endpoints', async () => {
      const caller = callerFor(regularUser);

      await expect(caller.admin.getStats()).rejects.toThrow('Admin access required');
      await expect(caller.admin.listUsers({ limit: 10, offset: 0 })).rejects.toThrow('Admin access required');
      await expect(caller.admin.listAllUploads({ limit: 10, offset: 0 })).rejects.toThrow('Admin access required');
      await expect(caller.admin.updateUserRole({ userId: adminUser.id, role: 'viewer' })).rejects.toThrow('Admin access required');
      await expect(caller.admin.deleteUser({ userId: adminUser.id })).rejects.toThrow('Admin access required');
    });
  });
});
