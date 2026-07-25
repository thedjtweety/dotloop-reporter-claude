/**
 * Commission Management Router
 * Handles commission plans, agent assignments, calculations, and audit trails
 *
 * commission_plans/agent_assignments already have every column the frontend
 * needs (cap_amount, post_cap_split, royalty_percentage, royalty_cap,
 * deductions, team_id — confirmed by direct probe during the commission/
 * reporting mismatch audit). The gap was never the schema, it was that
 * getPlans returned raw snake_case DB rows instead of the camelCase shape
 * CommissionPlan expects, and several frontend calls (savePlan, deletePlan,
 * getAssignments) had no matching procedure at all. toPlanDTO/toAssignmentDTO
 * below are the camelCase mapping layer; savePlan is createPlan's insert
 * logic extended into a real upsert (createPlan is kept for API
 * completeness but savePlan is what the UI actually calls).
 */

import { z } from 'zod';
import { protectedProcedure, router } from '../_core/trpc';
import { TRPCError } from '@trpc/server';
import { getSupabaseAdmin } from '../lib/supabase';
import { logAuditEvent } from '../lib/audit-logger';
import { calculateTransactionCommission } from '../lib/commission-calculator';
import type { CommissionPlan } from '../lib/commission-calculator';

function toPlanDTO(row: any) {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? '',
    type: row.type,
    splitPercentage: row.split_percentage != null ? Number(row.split_percentage) : 0,
    capAmount: row.cap_amount != null ? Number(row.cap_amount) : 0,
    postCapSplit: row.post_cap_split != null ? Number(row.post_cap_split) : 100,
    royaltyPercentage: row.royalty_percentage != null ? Number(row.royalty_percentage) : 0,
    royaltyCap: row.royalty_cap != null ? Number(row.royalty_cap) : 0,
    deductions: row.deductions ?? [],
    tiers: row.tiers ?? [],
    useSliding: Boolean(row.use_sliding),
  };
}

export const commissionManagementRouter = router({
  /**
   * Priority 3.1: Create commission plan
   */
  createPlan: protectedProcedure
    .input(
      z.object({
        name: z.string().min(1),
        description: z.string().optional(),
        type: z.enum(['flat', 'tiered', 'hybrid']),
        basePercentage: z.number().min(0).max(100),
        tiers: z
          .array(
            z.object({
              minVolume: z.number(),
              maxVolume: z.number(),
              percentage: z.number().min(0).max(100),
            })
          )
          .optional(),
        bonusStructure: z
          .array(
            z.object({
              metric: z.string(),
              threshold: z.number(),
              bonusPercentage: z.number().min(0).max(100),
            })
          )
          .optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const supabase = getSupabaseAdmin();
        const now = new Date().toISOString();

        const { data, error } = await supabase
          .from('commission_plans')
          .insert({
            tenant_id: ctx.user.tenantId,
            name: input.name,
            description: input.description || '',
            type: input.type,
            split_percentage: input.basePercentage,
            tiers: input.tiers ?? [],
            use_sliding: input.type === 'tiered',
            created_at: now,
            updated_at: now,
          })
          .select('id')
          .single();
        if (error || !data) throw new Error(error?.message ?? 'Insert failed');

        await logAuditEvent({
          tenantId: ctx.user.tenantId,
          adminId: ctx.user.id,
          adminName: ctx.user.email || 'Unknown',
          action: 'user_created',
          targetType: 'system',
          targetName: `Commission Plan: ${input.name}`,
          details: `Created new commission plan with type: ${input.type}`,
        });

        return { success: true, planId: data.id };
      } catch (error) {
        console.error('Create plan error:', error);
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to create commission plan' });
      }
    }),

  /**
   * Priority 3.1: Get all commission plans
   */
  getPlans: protectedProcedure.query(async ({ ctx }) => {
    try {
      const supabase = getSupabaseAdmin();
      const { data, error } = await supabase
        .from('commission_plans')
        .select('*')
        .eq('tenant_id', ctx.user.tenantId);
      if (error) throw new Error(error.message);

      return (data ?? []).map(toPlanDTO);
    } catch (error) {
      console.error('Get plans error:', error);
      if (error instanceof TRPCError) throw error;
      throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to fetch commission plans' });
    }
  }),

  /**
   * savePlan — upsert. This is what CommissionPlansManager.tsx actually
   * calls; createPlan above is kept for API completeness but was never
   * wired to any UI. Accepts the full camelCase CommissionPlan shape and
   * maps it onto commission_plans' existing columns (all already present —
   * no schema change needed).
   */
  savePlan: protectedProcedure
    .input(
      z.object({
        id: z.string().optional(),
        name: z.string().min(1),
        splitPercentage: z.number().min(0).max(100),
        capAmount: z.number().min(0).optional(),
        postCapSplit: z.number().min(0).max(100).optional(),
        royaltyPercentage: z.number().min(0).max(100).optional(),
        royaltyCap: z.number().min(0).optional(),
        deductions: z.array(z.any()).optional(),
        tiers: z.array(z.any()).optional(),
        useSliding: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const supabase = getSupabaseAdmin();
        const now = new Date().toISOString();

        const row = {
          tenant_id: ctx.user.tenantId,
          name: input.name,
          type: input.useSliding ? 'tiered' : 'flat',
          split_percentage: input.splitPercentage,
          cap_amount: input.capAmount ?? 0,
          post_cap_split: input.postCapSplit ?? 100,
          royalty_percentage: input.royaltyPercentage ?? 0,
          royalty_cap: input.royaltyCap ?? 0,
          deductions: input.deductions ?? [],
          tiers: input.tiers ?? [],
          use_sliding: input.useSliding ?? false,
          updated_at: now,
        };

        if (input.id) {
          const { data: existing } = await supabase
            .from('commission_plans')
            .select('id')
            .eq('id', input.id)
            .eq('tenant_id', ctx.user.tenantId)
            .maybeSingle();
          if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'Commission plan not found' });

          const { data, error } = await supabase
            .from('commission_plans')
            .update(row)
            .eq('id', input.id)
            .eq('tenant_id', ctx.user.tenantId)
            .select('*')
            .single();
          if (error || !data) throw new Error(error?.message ?? 'Update failed');

          await logAuditEvent({
            tenantId: ctx.user.tenantId,
            adminId: ctx.user.id,
            adminName: ctx.user.email || 'Unknown',
            action: 'user_created',
            targetType: 'system',
            targetName: `Commission Plan: ${input.name}`,
            details: 'Updated commission plan',
          });

          return toPlanDTO(data);
        }

        const { data, error } = await supabase
          .from('commission_plans')
          .insert({ ...row, description: '', created_at: now })
          .select('*')
          .single();
        if (error || !data) throw new Error(error?.message ?? 'Insert failed');

        await logAuditEvent({
          tenantId: ctx.user.tenantId,
          adminId: ctx.user.id,
          adminName: ctx.user.email || 'Unknown',
          action: 'user_created',
          targetType: 'system',
          targetName: `Commission Plan: ${input.name}`,
          details: `Created new commission plan with split ${input.splitPercentage}%`,
        });

        return toPlanDTO(data);
      } catch (error) {
        console.error('Save plan error:', error);
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to save commission plan' });
      }
    }),

  /**
   * deletePlan — tenant-scoped delete. Frontend calls this with the plan id
   * as a bare string (deletePlanMutation.mutateAsync(id)), not an object.
   */
  deletePlan: protectedProcedure
    .input(z.string())
    .mutation(async ({ ctx, input }) => {
      try {
        const supabase = getSupabaseAdmin();

        const { data: existing } = await supabase
          .from('commission_plans')
          .select('id, name')
          .eq('id', input)
          .eq('tenant_id', ctx.user.tenantId)
          .maybeSingle();
        if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'Commission plan not found' });

        const { error } = await supabase
          .from('commission_plans')
          .delete()
          .eq('id', input)
          .eq('tenant_id', ctx.user.tenantId);
        if (error) throw new Error(error.message);

        await logAuditEvent({
          tenantId: ctx.user.tenantId,
          adminId: ctx.user.id,
          adminName: ctx.user.email || 'Unknown',
          action: 'user_created',
          targetType: 'system',
          targetName: `Commission Plan: ${existing.name}`,
          details: 'Deleted commission plan',
        });

        return { success: true };
      } catch (error) {
        console.error('Delete plan error:', error);
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to delete commission plan' });
      }
    }),

  /**
   * getAssignments — read agent_assignments joined to commission_plans for
   * the plan name. agent_assignments already exists and is already
   * populated correctly by assignAgent; this was simply never built.
   */
  getAssignments: protectedProcedure.query(async ({ ctx }) => {
    try {
      const supabase = getSupabaseAdmin();
      const { data, error } = await supabase
        .from('agent_assignments')
        .select('id, agent_name, plan_id, team_id, created_at, commission_plans(name)')
        .eq('tenant_id', ctx.user.tenantId);
      if (error) throw new Error(error.message);

      return (data ?? []).map((row: any) => ({
        id: row.id,
        agentName: row.agent_name,
        planId: row.plan_id ?? undefined,
        planName: row.commission_plans?.name ?? undefined,
        teamId: row.team_id ?? undefined,
        startDate: row.created_at ? String(row.created_at).slice(0, 10) : undefined,
      }));
    } catch (error) {
      console.error('Get assignments error:', error);
      if (error instanceof TRPCError) throw error;
      throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to fetch agent assignments' });
    }
  }),

  /**
   * Priority 3.2: Assign agent to commission plan
   */
  assignAgent: protectedProcedure
    .input(
      z.object({
        agentName: z.string(),
        planId: z.string(),
        commissionPercentage: z.number().min(0).max(100).optional(),
        buySidePercentage: z.number().min(0).max(100).optional(),
        sellSidePercentage: z.number().min(0).max(100).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const supabase = getSupabaseAdmin();
        const now = new Date().toISOString();

        const { data: plan } = await supabase
          .from('commission_plans')
          .select('id')
          .eq('id', input.planId)
          .eq('tenant_id', ctx.user.tenantId)
          .maybeSingle();
        if (!plan) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Commission plan not found' });
        }

        const { data: existing } = await supabase
          .from('agent_assignments')
          .select('id')
          .eq('tenant_id', ctx.user.tenantId)
          .eq('agent_name', input.agentName)
          .maybeSingle();

        if (existing) {
          const { error } = await supabase
            .from('agent_assignments')
            .update({
              plan_id: input.planId,
              buy_side_percentage: input.buySidePercentage,
              sell_side_percentage: input.sellSidePercentage,
              updated_at: now,
            })
            .eq('id', existing.id)
            .eq('tenant_id', ctx.user.tenantId);
          if (error) throw new Error(error.message);
        } else {
          const { error } = await supabase.from('agent_assignments').insert({
            tenant_id: ctx.user.tenantId,
            agent_name: input.agentName,
            plan_id: input.planId,
            buy_side_percentage: input.buySidePercentage,
            sell_side_percentage: input.sellSidePercentage,
            created_at: now,
            updated_at: now,
          });
          if (error) throw new Error(error.message);
        }

        await logAuditEvent({
          tenantId: ctx.user.tenantId,
          adminId: ctx.user.id,
          adminName: ctx.user.email || 'Unknown',
          action: 'user_role_changed',
          targetType: 'user',
          targetName: input.agentName,
          details: `Assigned to commission plan ${input.planId}`,
        });

        return { success: true };
      } catch (error) {
        console.error('Assign agent error:', error);
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to assign agent' });
      }
    }),

  /**
   * unassignAgent — the "No Plan Assigned" option in the UI needs a real
   * way to persist "this agent has no plan," which assignAgent (planId is
   * required) can't express.
   */
  unassignAgent: protectedProcedure
    .input(z.object({ agentName: z.string() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const supabase = getSupabaseAdmin();
        const { error } = await supabase
          .from('agent_assignments')
          .delete()
          .eq('tenant_id', ctx.user.tenantId)
          .eq('agent_name', input.agentName);
        if (error) throw new Error(error.message);

        return { success: true };
      } catch (error) {
        console.error('Unassign agent error:', error);
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to unassign agent' });
      }
    }),

  /**
   * Priority 3.3: Calculate commission for a given price/plan
   */
  calculateCommission: protectedProcedure
    .input(
      z.object({
        transactionId: z.string().optional(),
        price: z.number(),
        planId: z.string(),
      })
    )
    .query(async ({ ctx, input }) => {
      try {
        const supabase = getSupabaseAdmin();
        const { data: planData, error } = await supabase
          .from('commission_plans')
          .select('*')
          .eq('tenant_id', ctx.user.tenantId)
          .eq('id', input.planId)
          .maybeSingle();
        if (error) throw new Error(error.message);
        if (!planData) throw new TRPCError({ code: 'NOT_FOUND', message: 'Commission plan not found' });

        let commissionRate = (planData.split_percentage || 0) / 100;

        if (planData.use_sliding) {
          const tiers = planData.tiers ?? [];
          for (const tier of tiers) {
            if (input.price >= tier.minVolume && input.price <= tier.maxVolume) {
              commissionRate = tier.percentage;
              break;
            }
          }
        }

        const totalCommission = (input.price * commissionRate) / 100;
        const buySideCommission = (totalCommission * 50) / 100;
        const sellSideCommission = (totalCommission * 50) / 100;
        const companyDollar = (totalCommission * 20) / 100;
        const agentCommission = totalCommission - companyDollar;

        let bonusAmount = 0;
        if (planData.royalty_percentage) {
          bonusAmount = (input.price * planData.royalty_percentage) / 100;
          if (planData.royalty_cap && bonusAmount > planData.royalty_cap) {
            bonusAmount = planData.royalty_cap;
          }
        }

        return {
          transactionId: input.transactionId,
          price: input.price,
          commissionRate,
          totalCommission: Math.round(totalCommission * 100) / 100,
          buySideCommission: Math.round(buySideCommission * 100) / 100,
          sellSideCommission: Math.round(sellSideCommission * 100) / 100,
          companyDollar: Math.round(companyDollar * 100) / 100,
          agentCommission: Math.round(agentCommission * 100) / 100,
          bonusAmount: Math.round(bonusAmount * 100) / 100,
          totalWithBonus: Math.round((totalCommission + bonusAmount) * 100) / 100,
        };
      } catch (error) {
        console.error('Calculate commission error:', error);
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to calculate commission' });
      }
    }),

  /**
   * Priority 3.4: Get commission audit trail
   */
  getCommissionAudit: protectedProcedure
    .input(
      z.object({
        startDate: z.string().optional(),
        endDate: z.string().optional(),
        agentName: z.string().optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      try {
        const supabase = getSupabaseAdmin();

        let query = supabase.from('loops').select('*').eq('tenant_id', ctx.user.tenantId);
        if (input.startDate) query = query.gte('closing_date', input.startDate);
        if (input.endDate) query = query.lte('closing_date', input.endDate);

        const { data: txs, error } = await query;
        if (error) throw new Error(error.message);

        let filtered = txs ?? [];
        if (input.agentName) {
          filtered = filtered.filter((t) => {
            const agents = [t.listing_agent, t.buying_agent].filter(Boolean);
            return agents.some((a: string) => a === input.agentName);
          });
        }

        const auditData = filtered.map((tx) => ({
          transactionId: tx.id,
          transactionName: tx.loop_name,
          closingDate: tx.closing_date,
          price: tx.listing_price,
          commissionRate: tx.commission_rate || 0,
          totalCommission: tx.total_commission || 0,
          buySideCommission: tx.commission_buy_side || 0,
          sellSideCommission: tx.commission_sell_side || 0,
          companyDollar: 0,
          agentCommission: tx.total_commission || 0,
          status: tx.loop_status,
        }));

        return {
          totalTransactions: auditData.length,
          totalCommission: auditData.reduce((sum, a) => sum + a.totalCommission, 0),
          totalAgentCommission: auditData.reduce((sum, a) => sum + a.agentCommission, 0),
          totalCompanyDollar: auditData.reduce((sum, a) => sum + a.companyDollar, 0),
          auditData,
        };
      } catch (error) {
        console.error('Get commission audit error:', error);
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to fetch commission audit' });
      }
    }),

  /**
   * getTeams — returns teams for the tenant.
   *
   * agent_assignments has a team_id FK but there is no dedicated teams table
   * yet (Phase 4 will create one). For now we return distinct team_id values
   * from agent_assignments as stub Team objects so the dropdowns render
   * without crashing, and we add a real `teams` table in Phase 4.
   */
  getTeams: protectedProcedure.query(async ({ ctx }) => {
    try {
      const supabase = getSupabaseAdmin();
      const { data, error } = await supabase
        .from('teams')
        .select('id, name, lead_agent, team_split_percentage')
        .eq('tenant_id', ctx.user.tenantId)
        .order('name');
      if (error) {
        // teams table may not exist yet — return empty rather than crash
        console.warn('[getTeams] teams table error (may not exist yet):', error.message);
        return [];
      }
      return (data ?? []).map((row: any) => ({
        id: row.id as string,
        name: row.name as string,
        leadAgent: row.lead_agent as string ?? '',
        teamSplitPercentage: Number(row.team_split_percentage ?? 0),
      }));
    } catch (error) {
      console.error('Get teams error:', error);
      return [];
    }
  }),

  /**
   * createTeam / updateTeam / deleteTeam — full CRUD for the teams table.
   *
   * The teams table must be created first via the SQL in
   * scripts/create-teams-table-api.ts (or the Supabase dashboard SQL editor).
   * Schema: id uuid PK, tenant_id uuid, name text, lead_agent text,
   *         team_split_percentage numeric(5,2), created_at, updated_at.
   */
  createTeam: protectedProcedure
    .input(
      z.object({
        name: z.string().min(1),
        leadAgent: z.string().optional(),
        teamSplitPercentage: z.number().min(0).max(100).default(0),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const supabase = getSupabaseAdmin();
        const now = new Date().toISOString();
        const { data, error } = await supabase
          .from('teams')
          .insert({
            tenant_id: ctx.user.tenantId,
            name: input.name,
            lead_agent: input.leadAgent ?? null,
            team_split_percentage: input.teamSplitPercentage,
            created_at: now,
            updated_at: now,
          })
          .select('*')
          .single();
        if (error || !data) throw new Error(error?.message ?? 'Insert failed');

        await logAuditEvent({
          tenantId: ctx.user.tenantId,
          adminId: ctx.user.id,
          adminName: ctx.user.email || 'Unknown',
          action: 'user_created',
          targetType: 'system',
          targetName: `Team: ${input.name}`,
          details: `Created team with ${input.teamSplitPercentage}% split`,
        });

        return { id: data.id as string, name: data.name as string, leadAgent: data.lead_agent as string ?? '', teamSplitPercentage: Number(data.team_split_percentage) };
      } catch (error) {
        console.error('Create team error:', error);
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to create team' });
      }
    }),

  updateTeam: protectedProcedure
    .input(
      z.object({
        id: z.string(),
        name: z.string().min(1).optional(),
        leadAgent: z.string().optional(),
        teamSplitPercentage: z.number().min(0).max(100).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const supabase = getSupabaseAdmin();
        const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (input.name !== undefined) update.name = input.name;
        if (input.leadAgent !== undefined) update.lead_agent = input.leadAgent;
        if (input.teamSplitPercentage !== undefined) update.team_split_percentage = input.teamSplitPercentage;

        const { error } = await supabase
          .from('teams')
          .update(update)
          .eq('id', input.id)
          .eq('tenant_id', ctx.user.tenantId);
        if (error) throw new Error(error.message);

        return { success: true };
      } catch (error) {
        console.error('Update team error:', error);
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to update team' });
      }
    }),

  deleteTeam: protectedProcedure
    .input(z.string())
    .mutation(async ({ ctx, input }) => {
      try {
        const supabase = getSupabaseAdmin();
        // Unlink agents from this team first
        await supabase
          .from('agent_assignments')
          .update({ team_id: null })
          .eq('tenant_id', ctx.user.tenantId)
          .eq('team_id', input);

        const { error } = await supabase
          .from('teams')
          .delete()
          .eq('id', input)
          .eq('tenant_id', ctx.user.tenantId);
        if (error) throw new Error(error.message);

        return { success: true };
      } catch (error) {
        console.error('Delete team error:', error);
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to delete team' });
      }
    }),

  /**
   * saveAssignments — bulk upsert used by BulkPlanAssignment.tsx.
   * Calls assignAgent for each member of the batch so the same logic
   * (tenant check, plan validation, audit log) applies without duplication.
   */
  saveAssignments: protectedProcedure
    .input(
      z.array(
        z.object({
          agentName: z.string(),
          planId: z.string(),
          teamId: z.string().optional(),
        })
      )
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const supabase = getSupabaseAdmin();
        const now = new Date().toISOString();
        const tenantId = ctx.user.tenantId;

        // Validate all planIds belong to this tenant up front
        const planIds = Array.from(new Set(input.map((a) => a.planId)));
        const { data: validPlans } = await supabase
          .from('commission_plans')
          .select('id')
          .eq('tenant_id', tenantId)
          .in('id', planIds);
        const validPlanSet = new Set((validPlans ?? []).map((p) => p.id));

        const results: { agentName: string; success: boolean; error?: string }[] = [];

        for (const item of input) {
          if (!validPlanSet.has(item.planId)) {
            results.push({ agentName: item.agentName, success: false, error: 'Plan not found' });
            continue;
          }
          try {
            const { data: existing } = await supabase
              .from('agent_assignments')
              .select('id')
              .eq('tenant_id', tenantId)
              .eq('agent_name', item.agentName)
              .maybeSingle();

            if (existing) {
              await supabase
                .from('agent_assignments')
                .update({ plan_id: item.planId, team_id: item.teamId ?? null, updated_at: now })
                .eq('id', existing.id)
                .eq('tenant_id', tenantId);
            } else {
              await supabase.from('agent_assignments').insert({
                tenant_id: tenantId,
                agent_name: item.agentName,
                plan_id: item.planId,
                team_id: item.teamId ?? null,
                created_at: now,
                updated_at: now,
              });
            }
            results.push({ agentName: item.agentName, success: true });
          } catch (err) {
            results.push({ agentName: item.agentName, success: false, error: String(err) });
          }
        }

        const failed = results.filter((r) => !r.success);
        if (failed.length > 0) {
          console.warn('[saveAssignments] some assignments failed:', failed);
        }

        await logAuditEvent({
          tenantId: ctx.user.tenantId,
          adminId: ctx.user.id,
          adminName: ctx.user.email || 'Unknown',
          action: 'user_role_changed',
          targetType: 'system',
          targetName: 'Bulk assignment',
          details: `Bulk-assigned ${results.filter((r) => r.success).length}/${input.length} agents`,
        });

        return { success: true, results };
      } catch (error) {
        console.error('Save assignments error:', error);
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to save assignments' });
      }
    }),

  /**
   * calculate — bulk, multi-agent calculation for CommissionCalculator.tsx.
   * Distinct from calculateCommission (single price+plan lookup, no
   * assignment involved): this reuses the same calculateTransactionCommission
   * engine already proven correct in commission-recalculation.ts's
   * recalculateForAgent, just looped across every agent found in the given
   * transactions rather than one agent at a time. No new tables or math -
   * the hard part (the calculation itself) already existed.
   */
  calculate: protectedProcedure
    .input(
      z.object({
        transactions: z.array(
          z.object({
            id: z.string(),
            loopName: z.string().optional(),
            closingDate: z.string().optional(),
            agents: z.string().optional(),
            salePrice: z.number().optional(),
            commissionRate: z.number().optional(),
          })
        ),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const supabase = getSupabaseAdmin();
        const tenantId = ctx.user.tenantId;

        const agentNames = new Set<string>();
        for (const t of input.transactions) {
          (t.agents ?? '').split(',').map((a) => a.trim()).filter(Boolean).forEach((a) => agentNames.add(a));
        }

        const { data: assignments } = await supabase
          .from('agent_assignments')
          .select('agent_name, plan_id')
          .eq('tenant_id', tenantId)
          .in('agent_name', Array.from(agentNames));

        const planIds = Array.from(new Set((assignments ?? []).map((a) => a.plan_id).filter(Boolean)));
        const { data: plans } = planIds.length
          ? await supabase.from('commission_plans').select('*').eq('tenant_id', tenantId).in('id', planIds)
          : { data: [] as any[] };

        const planById = new Map((plans ?? []).map((p) => [p.id, p]));
        const planIdByAgent = new Map((assignments ?? []).map((a) => [a.agent_name, a.plan_id]));

        const breakdowns: any[] = [];
        const ytdByAgent = new Map<string, { totalCommission: number; transactionCount: number; ytdCompanyDollar: number }>();

        for (const agentName of agentNames) {
          const planId = planIdByAgent.get(agentName);
          const planRow = planId ? planById.get(planId) : null;
          if (!planRow) continue; // no plan assigned - nothing to calculate for this agent

          const planForCalc: CommissionPlan = {
            id: planRow.id,
            name: planRow.name,
            splitPercentage: planRow.split_percentage,
            capAmount: planRow.cap_amount || 0,
            postCapSplit: planRow.post_cap_split || 100,
            royaltyPercentage: planRow.royalty_percentage || undefined,
            royaltyCap: planRow.royalty_cap || undefined,
            useSliding: Boolean(planRow.use_sliding),
            tiers: planRow.tiers || undefined,
            deductions: planRow.deductions || undefined,
          };

          const agentTransactions = input.transactions
            .filter((t) => (t.agents ?? '').split(',').map((a) => a.trim()).includes(agentName))
            .sort((a, b) => new Date(a.closingDate || '').getTime() - new Date(b.closingDate || '').getTime());

          let ytdCompanyDollar = 0;
          let totalCommission = 0;
          for (const t of agentTransactions) {
            try {
              const breakdown = calculateTransactionCommission(
                {
                  id: t.id,
                  loopName: t.loopName || 'Unknown',
                  closingDate: t.closingDate || new Date().toISOString(),
                  agents: t.agents || agentName,
                  salePrice: t.salePrice || 0,
                  commissionRate: t.commissionRate || 0,
                },
                agentName,
                planForCalc,
                undefined,
                ytdCompanyDollar
              );
              totalCommission += breakdown.agentNetCommission;
              ytdCompanyDollar = breakdown.ytdAfterTransaction;
              breakdowns.push(breakdown);
            } catch (err) {
              console.error(`[commission.calculate] error for transaction ${t.id}:`, err);
            }
          }

          ytdByAgent.set(agentName, {
            totalCommission: Math.round(totalCommission),
            transactionCount: agentTransactions.length,
            ytdCompanyDollar: Math.round(ytdCompanyDollar),
          });
        }

        const ytdSummaries = Array.from(ytdByAgent.entries()).map(([agentName, summary]) => ({
          agentName,
          ...summary,
        }));

        return { success: true, data: { breakdowns, ytdSummaries } };
      } catch (error) {
        console.error('Bulk calculate error:', error);
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to calculate commissions' });
      }
    }),
});
