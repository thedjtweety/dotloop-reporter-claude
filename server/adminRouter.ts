import { protectedProcedure, protectedProcedureWithErrorHandling, router } from './_core/trpc';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { getSupabaseAdmin } from './lib/supabase';
import { deleteUpload } from './uploadDb';

/**
 * Admin-only middleware with error handling
 * Ensures the user has admin role before allowing access to admin endpoints
 */
const adminProcedure = protectedProcedureWithErrorHandling.use(({ ctx, next }) => {
  if (ctx.user.role !== 'admin') {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Admin access required',
    });
  }
  return next({ ctx });
});

export const adminRouter = router({
  /**
   * Get system statistics for the current tenant
   */
  getStats: adminProcedure.query(async ({ ctx }) => {
    const supabase = getSupabaseAdmin();

    const { data: tenantUsers, error: usersError } = await supabase
      .from('users')
      .select('role')
      .eq('tenant_id', ctx.user.tenantId);
    if (usersError) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: usersError.message });

    const { data: tenantUploads, error: uploadsError } = await supabase
      .from('uploads')
      .select('record_count')
      .eq('tenant_id', ctx.user.tenantId);
    if (uploadsError) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: uploadsError.message });

    const users = tenantUsers ?? [];
    const uploads = tenantUploads ?? [];

    return {
      users: {
        total: users.length,
        admins: users.filter((u) => u.role === 'admin').length,
        regular: users.filter((u) => u.role !== 'admin').length,
      },
      uploads: {
        total: uploads.length,
        totalRecords: uploads.reduce((sum, u) => sum + (u.record_count || 0), 0),
      },
    };
  }),

  /**
   * List all users in the tenant with their upload counts
   */
  listUsers: adminProcedure
    .input(
      z.object({
        limit: z.number().min(1).max(100).default(50),
        offset: z.number().min(0).default(0),
      })
    )
    .query(async ({ ctx, input }) => {
      const supabase = getSupabaseAdmin();

      const { data: tenantUsers, error } = await supabase
        .from('users')
        .select('*')
        .eq('tenant_id', ctx.user.tenantId)
        .order('created_at', { ascending: false })
        .range(input.offset, input.offset + input.limit - 1);
      if (error) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: error.message });

      const { data: tenantUploads, error: uploadsError } = await supabase
        .from('uploads')
        .select('user_id')
        .eq('tenant_id', ctx.user.tenantId);
      if (uploadsError) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: uploadsError.message });

      const uploadCounts = new Map<string, number>();
      for (const upload of tenantUploads ?? []) {
        uploadCounts.set(upload.user_id, (uploadCounts.get(upload.user_id) ?? 0) + 1);
      }

      return (tenantUsers ?? []).map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        createdAt: u.created_at,
        updatedAt: u.updated_at,
        uploadCount: uploadCounts.get(u.id) ?? 0,
      }));
    }),

  /**
   * Get all uploads across all users in the tenant
   */
  listAllUploads: adminProcedure
    .input(
      z.object({
        limit: z.number().min(1).max(100).default(50),
        offset: z.number().min(0).default(0),
      })
    )
    .query(async ({ ctx, input }) => {
      const supabase = getSupabaseAdmin();

      const { data: tenantUploads, error } = await supabase
        .from('uploads')
        .select('*')
        .eq('tenant_id', ctx.user.tenantId)
        .order('uploaded_at', { ascending: false })
        .range(input.offset, input.offset + input.limit - 1);
      if (error) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: error.message });

      const userIds = Array.from(new Set((tenantUploads ?? []).map((u) => u.user_id)));
      const { data: tenantUsers, error: usersError } = await supabase
        .from('users')
        .select('id, name, email')
        .in('id', userIds.length > 0 ? userIds : ['00000000-0000-0000-0000-000000000000']);
      if (usersError) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: usersError.message });

      const userMap = new Map((tenantUsers ?? []).map((u) => [u.id, u]));

      return (tenantUploads ?? []).map((upload) => ({
        id: upload.id,
        fileName: upload.file_name,
        recordCount: upload.record_count,
        uploadedAt: upload.uploaded_at,
        userId: upload.user_id,
        userName: userMap.get(upload.user_id)?.name ?? null,
        userEmail: userMap.get(upload.user_id)?.email ?? null,
      }));
    }),

  /**
   * Delete an upload (admin can delete any upload in the tenant)
   */
  deleteUpload: adminProcedure
    .input(
      z.object({
        uploadId: z.string(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      await deleteUpload(input.uploadId, ctx.user.tenantId, true, ctx.user);
      return { success: true };
    }),

  /**
   * Update user role (promote/demote admin)
   */
  updateUserRole: adminProcedure
    .input(
      z.object({
        userId: z.string(),
        role: z.enum(['admin', 'broker', 'agent', 'viewer']),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const supabase = getSupabaseAdmin();

      const { data: userToUpdate } = await supabase
        .from('users')
        .select('name, role')
        .eq('id', input.userId)
        .eq('tenant_id', ctx.user.tenantId)
        .maybeSingle();
      if (!userToUpdate) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'User not found' });
      }
      const userName = userToUpdate.name || 'Unknown User';
      const oldRole = userToUpdate.role || 'viewer';

      const { error } = await supabase
        .from('users')
        .update({ role: input.role })
        .eq('id', input.userId)
        .eq('tenant_id', ctx.user.tenantId);
      if (error) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: error.message });

      await supabase.from('audit_log').insert({
        tenant_id: ctx.user.tenantId,
        user_id: ctx.user.id,
        action: 'user_role_changed',
        resource_type: 'user',
        resource_id: input.userId,
        details: {
          adminName: ctx.user.name || 'Unknown Admin',
          adminEmail: ctx.user.email ?? null,
          targetName: userName,
          raw: JSON.stringify({ oldRole, newRole: input.role, changedBy: ctx.user.id }),
        },
      });

      return { success: true };
    }),

  /**
   * Delete a user and all their uploads
   */
  deleteUser: adminProcedure
    .input(
      z.object({
        userId: z.string(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      if (input.userId === ctx.user.id) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Cannot delete your own account',
        });
      }

      const supabase = getSupabaseAdmin();

      const { data: userToDelete } = await supabase
        .from('users')
        .select('name')
        .eq('id', input.userId)
        .eq('tenant_id', ctx.user.tenantId)
        .maybeSingle();
      if (!userToDelete) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'User not found' });
      }
      const userName = userToDelete.name || 'Unknown User';

      // Delete user's uploads first (loops cascade via upload_id FK)
      await supabase.from('uploads').delete().eq('user_id', input.userId).eq('tenant_id', ctx.user.tenantId);

      const { error } = await supabase
        .from('users')
        .delete()
        .eq('id', input.userId)
        .eq('tenant_id', ctx.user.tenantId);
      if (error) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: error.message });

      await supabase.from('audit_log').insert({
        tenant_id: ctx.user.tenantId,
        user_id: ctx.user.id,
        action: 'user_deleted',
        resource_type: 'user',
        resource_id: input.userId,
        details: {
          adminName: ctx.user.name || 'Unknown Admin',
          adminEmail: ctx.user.email ?? null,
          targetName: userName,
          raw: JSON.stringify({ deletedBy: ctx.user.id }),
        },
      });

      return { success: true };
    }),
});
