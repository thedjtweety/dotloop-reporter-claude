/**
 * Commission Recalculation Router
 * Handles real-time commission recalculation when agents are assigned or plans change.
 *
 * Only recalculateForAgent has a live caller (AgentAssignment.tsx). The other
 * procedures this file used to export (recalculateForPlan,
 * getAgentCommissionSummary, getAllAgentCommissionSummaries, recalculateAll)
 * had zero callers anywhere — recalculateForPlan's own internal
 * `ctx.trpc.commissionRecalculation...` self-call wasn't even valid tRPC
 * context usage — so they were dropped rather than migrated.
 */

import { router, protectedProcedure } from '../_core/trpc';
import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { getSupabaseAdmin } from '../lib/supabase';
import { calculateTransactionCommission } from '../lib/commission-calculator';
import type { CommissionPlan } from '../lib/commission-calculator';

export const commissionRecalculationRouter = router({
  /**
   * Recalculate commissions for all transactions of a specific agent
   * Returns updated commission totals and transaction count
   */
  recalculateForAgent: protectedProcedure
    .input(z.object({
      agentName: z.string().min(1, 'Agent name is required'),
    }))
    .mutation(async ({ ctx, input }) => {
      try {
        const supabase = getSupabaseAdmin();
        const tenantId = ctx.user.tenantId;
        const trimmedAgentName = input.agentName.trim();

        console.log(`[commissionRecalculation.recalculateForAgent] Starting recalculation for agent: ${input.agentName}`);

        // Step 1: Get agent's commission plan assignment
        const { data: assignment, error: assignmentError } = await supabase
          .from('agent_assignments')
          .select('*')
          .eq('tenant_id', tenantId)
          .ilike('agent_name', trimmedAgentName)
          .maybeSingle();
        if (assignmentError) throw new Error(assignmentError.message);

        if (!assignment) {
          return {
            success: false,
            error: `Agent "${input.agentName}" does not have a commission plan assigned`,
            transactionCount: 0,
            totalCommission: 0,
          };
        }

        // Step 2: Get the commission plan
        const { data: plan, error: planError } = await supabase
          .from('commission_plans')
          .select('*')
          .eq('id', assignment.plan_id)
          .eq('tenant_id', tenantId)
          .maybeSingle();
        if (planError) throw new Error(planError.message);

        if (!plan) {
          return {
            success: false,
            error: `Commission plan not found for assignment`,
            transactionCount: 0,
            totalCommission: 0,
          };
        }

        // Step 3: Get all loops (transactions) for this tenant
        const { data: allLoops, error: loopsError } = await supabase
          .from('loops')
          .select('*')
          .eq('tenant_id', tenantId);
        if (loopsError) throw new Error(loopsError.message);

        // Filter loops where this agent is listed
        const relevantTransactions = (allLoops ?? []).filter((t) => {
          const agentsList = [t.listing_agent, t.buying_agent].filter(Boolean);
          return agentsList.some((a: string) => a.toLowerCase() === trimmedAgentName.toLowerCase());
        });

        // Step 4: Recalculate commissions for each transaction, sorted by closing date for YTD accuracy
        let totalCommission = 0;
        let ytdCompanyDollar = 0;
        const commissionBreakdowns: any[] = [];

        const sortedTransactions = relevantTransactions.sort((a, b) => {
          const dateA = new Date(a.closing_date || a.created_at_dotloop || '').getTime();
          const dateB = new Date(b.closing_date || b.created_at_dotloop || '').getTime();
          return dateA - dateB;
        });

        const planForCalc: CommissionPlan = {
          id: plan.id,
          name: plan.name,
          splitPercentage: plan.split_percentage,
          capAmount: plan.cap_amount || 0,
          postCapSplit: plan.post_cap_split || 100,
          royaltyPercentage: plan.royalty_percentage || undefined,
          royaltyCap: plan.royalty_cap || undefined,
          useSliding: Boolean(plan.use_sliding),
          tiers: plan.tiers || undefined,
          deductions: plan.deductions || undefined,
        };

        for (const transaction of sortedTransactions) {
          try {
            const breakdown = calculateTransactionCommission(
              {
                id: transaction.id,
                loopName: transaction.loop_name || 'Unknown',
                closingDate: transaction.closing_date || transaction.created_at_dotloop || new Date().toISOString(),
                agents: [transaction.listing_agent, transaction.buying_agent].filter(Boolean).join(', ') || input.agentName,
                salePrice: transaction.sale_price || transaction.listing_price || 0,
                commissionRate: transaction.commission_rate || 0,
              },
              trimmedAgentName,
              planForCalc,
              undefined, // No team for now
              ytdCompanyDollar
            );

            totalCommission += breakdown.agentNetCommission;
            ytdCompanyDollar = breakdown.ytdAfterTransaction;
            commissionBreakdowns.push(breakdown);
          } catch (error) {
            console.error(`[commissionRecalculation] Error calculating commission for transaction ${transaction.id}:`, error);
          }
        }

        console.log(`[commissionRecalculation.recalculateForAgent] Completed: ${relevantTransactions.length} transactions, total commission: $${totalCommission}`);

        return {
          success: true,
          agentName: input.agentName,
          transactionCount: relevantTransactions.length,
          totalCommission: Math.round(totalCommission),
          ytdCompanyDollar: Math.round(ytdCompanyDollar),
          commissionBreakdowns,
          message: `Recalculated ${relevantTransactions.length} transactions for ${input.agentName}`,
        };
      } catch (error) {
        console.error('[commissionRecalculation.recalculateForAgent]', error);
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: error instanceof Error ? error.message : 'Failed to recalculate commissions',
        });
      }
    }),
});
