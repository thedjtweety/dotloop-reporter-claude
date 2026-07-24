/**
 * Audit Logging Helper
 * Tracks all user actions and data changes for compliance and debugging.
 *
 * Backed by the live Postgres `audit_log` table. Fields this module
 * historically tracked but that table has no dedicated column for
 * (adminName, adminEmail, targetName) are folded into `details` jsonb.
 */

import { getSupabaseAdmin } from './supabase';

export type AuditAction =
  | 'user_created'
  | 'user_deleted'
  | 'user_role_changed'
  | 'upload_deleted'
  | 'upload_viewed'
  | 'settings_changed'
  | 'data_exported'
  | 'tenant_settings_changed'
  | 'oauth_connected'
  | 'oauth_disconnected';

export type AuditTargetType = 'user' | 'upload' | 'system' | 'tenant';

export interface AuditLogEntry {
  tenantId: string;
  adminId: string;
  adminName: string;
  adminEmail?: string;
  action: AuditAction;
  targetType?: AuditTargetType;
  targetId?: string | number;
  targetName?: string;
  details?: string;
  ipAddress?: string;
  userAgent?: string;
}

/**
 * Log an audit event
 */
export async function logAuditEvent(entry: AuditLogEntry): Promise<void> {
  try {
    const supabase = getSupabaseAdmin();

    const { error } = await supabase.from('audit_log').insert({
      tenant_id: entry.tenantId,
      user_id: entry.adminId,
      action: entry.action,
      resource_type: entry.targetType ?? null,
      resource_id: entry.targetId != null ? String(entry.targetId) : null,
      details: {
        adminName: entry.adminName,
        adminEmail: entry.adminEmail ?? null,
        targetName: entry.targetName ?? null,
        raw: entry.details ?? null,
      },
      ip_address: entry.ipAddress ?? null,
      user_agent: entry.userAgent ?? null,
    });

    if (error) {
      console.error('Error logging audit event:', error.message);
      return;
    }

    console.log(`[Audit] ${entry.action} by ${entry.adminName} on ${entry.targetType}:${entry.targetId}`);
  } catch (error) {
    console.error('Error logging audit event:', error);
  }
}
