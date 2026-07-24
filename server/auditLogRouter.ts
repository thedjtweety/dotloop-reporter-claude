import { router, adminProcedure, adminProcedureWithErrorHandling } from './_core/trpc';
import { z } from 'zod';
import { getSupabaseAdmin } from './lib/supabase';

/**
 * Audit Log Router
 * Provides endpoints for logging and retrieving admin actions.
 *
 * Backed by the live Postgres `audit_log` table (tenant_id, user_id, action,
 * resource_type, resource_id, details jsonb, created_at). Fields this router
 * historically tracked but that table has no dedicated column for
 * (adminName, adminEmail, targetName) are folded into `details` jsonb on
 * write and unpacked again on read, so the tRPC contract below is unchanged.
 */

const ACTIONS = [
  'user_created',
  'user_deleted',
  'user_role_changed',
  'upload_deleted',
  'upload_viewed',
  'settings_changed',
  'data_exported',
] as const;

interface AuditLogRow {
  id: string;
  tenant_id: string;
  user_id: string | null;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  details: { adminName?: string; adminEmail?: string; targetName?: string; raw?: string } | null;
  created_at: string;
}

function toLogEntry(row: AuditLogRow) {
  return {
    id: row.id,
    createdAt: row.created_at,
    action: row.action,
    adminId: row.user_id,
    adminName: row.details?.adminName ?? 'Unknown Admin',
    adminEmail: row.details?.adminEmail ?? null,
    targetType: row.resource_type,
    targetId: row.resource_id,
    targetName: row.details?.targetName ?? null,
    details: row.details?.raw ?? null,
  };
}

export const auditLogRouter = router({
  /**
   * Create a new audit log entry
   * Called automatically by admin actions
   */
  create: adminProcedureWithErrorHandling
    .input(z.object({
      action: z.enum(ACTIONS),
      targetType: z.enum(['user', 'upload', 'system']).optional(),
      targetId: z.number().optional(),
      targetName: z.string().optional(),
      details: z.string().optional(), // JSON string
      ipAddress: z.string().optional(),
      userAgent: z.string().optional(),
    }))
    .mutation(async ({ ctx, input }: { ctx: any; input: any }) => {
      const { user } = ctx;
      const supabase = getSupabaseAdmin();

      const { error } = await supabase.from('audit_log').insert({
        tenant_id: user.tenantId,
        user_id: user.id,
        action: input.action,
        resource_type: input.targetType ?? null,
        resource_id: input.targetId != null ? String(input.targetId) : null,
        details: {
          adminName: user.name || 'Unknown Admin',
          adminEmail: user.email ?? null,
          targetName: input.targetName ?? null,
          raw: input.details ?? null,
        },
        ip_address: input.ipAddress ?? null,
        user_agent: input.userAgent ?? null,
      });
      if (error) throw new Error(`Failed to create audit log: ${error.message}`);

      return { success: true };
    }),

  /**
   * List audit logs with filtering and pagination
   */
  list: adminProcedureWithErrorHandling
    .input(z.object({
      limit: z.number().min(1).max(100).default(50),
      offset: z.number().min(0).default(0),
      action: z.enum(ACTIONS).optional(),
      adminId: z.string().optional(),
      targetType: z.enum(['user', 'upload', 'system']).optional(),
      startDate: z.string().optional(), // ISO date string
      endDate: z.string().optional(), // ISO date string
    }))
    .query(async ({ ctx, input }: { ctx: any; input: any }) => {
      const supabase = getSupabaseAdmin();

      let query = supabase
        .from('audit_log')
        .select('*', { count: 'exact' })
        .eq('tenant_id', ctx.user.tenantId)
        .order('created_at', { ascending: false })
        .range(input.offset, input.offset + input.limit - 1);

      if (input.action) query = query.eq('action', input.action);
      if (input.adminId) query = query.eq('user_id', input.adminId);
      if (input.targetType) query = query.eq('resource_type', input.targetType);
      if (input.startDate) query = query.gte('created_at', new Date(input.startDate).toISOString());
      if (input.endDate) query = query.lte('created_at', new Date(input.endDate).toISOString());

      const { data, error, count } = await query;
      if (error) throw new Error(`Failed to list audit logs: ${error.message}`);

      const logs = (data ?? []).map(toLogEntry);
      const total = count ?? logs.length;

      return {
        logs,
        total,
        hasMore: input.offset + logs.length < total,
      };
    }),

  /**
   * Get audit log statistics
   */
  getStats: adminProcedureWithErrorHandling
    .query(async ({ ctx }: { ctx: any }) => {
      const supabase = getSupabaseAdmin();

      const { count: total, error: totalError } = await supabase
        .from('audit_log')
        .select('*', { count: 'exact', head: true })
        .eq('tenant_id', ctx.user.tenantId);
      if (totalError) throw new Error(`Failed to load audit log stats: ${totalError.message}`);

      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      const { count: recentActivity, error: recentError } = await supabase
        .from('audit_log')
        .select('*', { count: 'exact', head: true })
        .eq('tenant_id', ctx.user.tenantId)
        .gte('created_at', yesterday.toISOString());
      if (recentError) throw new Error(`Failed to load audit log stats: ${recentError.message}`);

      // Aggregation (by action, by admin) done in JS — an admin-only audit
      // trail is small enough that this beats hand-rolling PostgREST group-bys.
      const { data: allRows, error: rowsError } = await supabase
        .from('audit_log')
        .select('action, user_id, details')
        .eq('tenant_id', ctx.user.tenantId);
      if (rowsError) throw new Error(`Failed to load audit log stats: ${rowsError.message}`);

      const byActionMap = new Map<string, number>();
      const byAdminMap = new Map<string, { adminName: string; count: number }>();
      for (const row of allRows ?? []) {
        byActionMap.set(row.action, (byActionMap.get(row.action) ?? 0) + 1);
        if (row.user_id) {
          const existing = byAdminMap.get(row.user_id);
          const adminName = (row.details as any)?.adminName ?? 'Unknown Admin';
          byAdminMap.set(row.user_id, { adminName, count: (existing?.count ?? 0) + 1 });
        }
      }

      const byAction = Array.from(byActionMap.entries()).map(([action, count]) => ({ action, count }));
      const activeAdmins = Array.from(byAdminMap.entries())
        .map(([adminId, { adminName, count }]) => ({ adminId, adminName, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 5);

      return {
        total: total ?? 0,
        byAction,
        recentActivity: recentActivity ?? 0,
        activeAdmins,
      };
    }),

  /**
   * Get audit logs for a specific target (user or upload)
   */
  getByTarget: adminProcedure
    .input(z.object({
      targetType: z.enum(['user', 'upload', 'system']),
      targetId: z.number(),
    }))
    .query(async ({ ctx, input }: { ctx: any; input: any }) => {
      const supabase = getSupabaseAdmin();

      const { data, error } = await supabase
        .from('audit_log')
        .select('*')
        .eq('tenant_id', ctx.user.tenantId)
        .eq('resource_type', input.targetType)
        .eq('resource_id', String(input.targetId))
        .order('created_at', { ascending: false });
      if (error) throw new Error(`Failed to load audit logs: ${error.message}`);

      return (data ?? []).map(toLogEntry);
    }),
});
