/**
 * Commission Management Router - Phase 3: Commission Management (3.1-3.4)
 * Handles commission plans, agent assignments, calculations, and audit trails
 *
 * NOTE: the live commission-management UI components (CommissionPlansManager,
 * BulkPlanAssignment, CommissionCalculator, AgentLeaderboardWithExport — all
 * @ts-nocheck) actually call trpc.commission.getTeams/getAssignments/
 * saveAssignments/savePlan/deletePlan/calculate, none of which this router
 * has ever exported — that mismatch predates this migration and is a
 * separate, substantial product gap, not something introduced or fixed
 * here. This migration only carries forward the 5 procedures that already
 * existed (createPlan, getPlans, assignAgent, calculateCommission,
 * getCommissionAudit) onto the new commission_plans/agent_assignments
 * tables and the live loops table.
 */

import { z } from 'zod';
import { protectedProcedure, router } from '../_core/trpc';
import { TRPCError } from '@trpc/server';
import { getSupabaseAdmin } from '../lib/supabase';
import { logAuditEvent } from '../lib/audit-logger';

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

      return (data ?? []).map((plan) => ({
        ...plan,
        tiers: plan.tiers ?? [],
      }));
    } catch (error) {
      console.error('Get plans error:', error);
      if (error instanceof TRPCError) throw error;
      throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to fetch commission plans' });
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
});
