/**
 * Reporting & Exports Router - Phase 4: Reporting & Exports (4.1-4.4)
 * Handles PDF generation, Excel export, report customization, and scheduled reports
 *
 * NOTE: ReportingComplete.tsx (@ts-nocheck) actually calls trpc.reporting.
 * getReports/getAgents/getSchedules/generateReport/deleteSchedule, none of
 * which this router has ever exported, and its scheduleReport call passes a
 * different input shape than the one below accepts — that mismatch predates
 * this migration and is a separate, substantial product gap, not something
 * introduced or fixed here. This migration only carries forward the 4
 * procedures that already existed, replacing schema.ts's dead `transactions`
 * table with the live `loops` table.
 */

import { z } from 'zod';
import { protectedProcedure, router } from '../_core/trpc';
import { TRPCError } from '@trpc/server';
import { getSupabaseAdmin } from '../lib/supabase';
import { logAuditEvent } from '../lib/audit-logger';

export interface ReportConfig {
  title: string;
  dateRange: {
    startDate: string;
    endDate: string;
  };
  metrics: string[];
  agentFilter?: string[];
  teamFilter?: string[];
  customBranding?: {
    logoUrl?: string;
    companyName?: string;
    primaryColor?: string;
  };
}

export interface ExcelExportConfig extends ReportConfig {
  includeCharts: boolean;
  includeFormatting: boolean;
  sheetNames?: string[];
}

export interface ScheduledReportConfig {
  name: string;
  frequency: 'daily' | 'weekly' | 'monthly';
  dayOfWeek?: number;
  dayOfMonth?: number;
  recipients: string[];
  reportConfig: ReportConfig;
  isActive: boolean;
}

export const reportingRouter = router({
  /**
   * Priority 4.1: Generate PDF Report
   */
  generatePdfReport: protectedProcedure
    .input(
      z.object({
        title: z.string(),
        startDate: z.string(),
        endDate: z.string(),
        metrics: z.array(z.string()),
        agentFilter: z.array(z.string()).optional(),
        customBranding: z
          .object({
            logoUrl: z.string().optional(),
            companyName: z.string().optional(),
            primaryColor: z.string().optional(),
          })
          .optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const supabase = getSupabaseAdmin();

        const { data: txs, error } = await supabase
          .from('loops')
          .select('*')
          .eq('tenant_id', ctx.user.tenantId)
          .gte('closing_date', input.startDate)
          .lte('closing_date', input.endDate);
        if (error) throw new Error(error.message);

        let filtered = txs ?? [];
        if (input.agentFilter && input.agentFilter.length > 0) {
          filtered = filtered.filter((t) => {
            const agents = [t.listing_agent, t.buying_agent].filter(Boolean);
            return agents.some((a: string) => input.agentFilter!.includes(a));
          });
        }

        const totalVolume = filtered.reduce((sum, t) => sum + (t.listing_price || 0), 0);
        const totalCommission = filtered.reduce((sum, t) => sum + (t.total_commission || 0), 0);
        const closedCount = filtered.filter(
          (t) => t.loop_status?.toLowerCase().includes('closed') || t.loop_status?.toLowerCase().includes('sold')
        ).length;
        const closingRate = filtered.length > 0 ? (closedCount / filtered.length) * 100 : 0;

        const pdfData = {
          title: input.title,
          generatedAt: new Date().toISOString(),
          reportPeriod: `${input.startDate} to ${input.endDate}`,
          branding: input.customBranding || {
            companyName: 'Dotloop Reporter',
            primaryColor: '#1e3a5f',
          },
          metrics: {
            totalTransactions: filtered.length,
            totalVolume,
            totalCommission,
            closingRate: closingRate.toFixed(2),
            averagePrice: filtered.length > 0 ? (totalVolume / filtered.length).toFixed(2) : 0,
          },
          transactions: filtered.slice(0, 100),
        };

        await logAuditEvent({
          tenantId: ctx.user.tenantId,
          adminId: ctx.user.id,
          adminName: ctx.user.email || 'Unknown',
          action: 'user_created',
          targetType: 'system',
          targetName: `PDF Report: ${input.title}`,
          details: `Generated PDF report for ${filtered.length} transactions`,
        });

        return {
          success: true,
          reportId: `pdf_${Date.now()}`,
          fileName: `${input.title}_${new Date().toISOString().split('T')[0]}.pdf`,
          pdfData,
        };
      } catch (error) {
        console.error('Generate PDF error:', error);
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to generate PDF report' });
      }
    }),

  /**
   * Priority 4.2: Generate Excel Export
   */
  generateExcelExport: protectedProcedure
    .input(
      z.object({
        title: z.string(),
        startDate: z.string(),
        endDate: z.string(),
        metrics: z.array(z.string()),
        includeCharts: z.boolean().default(true),
        includeFormatting: z.boolean().default(true),
        agentFilter: z.array(z.string()).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const supabase = getSupabaseAdmin();

        const { data: txs, error } = await supabase
          .from('loops')
          .select('*')
          .eq('tenant_id', ctx.user.tenantId)
          .gte('closing_date', input.startDate)
          .lte('closing_date', input.endDate);
        if (error) throw new Error(error.message);

        let filtered = txs ?? [];
        if (input.agentFilter && input.agentFilter.length > 0) {
          filtered = filtered.filter((t) => {
            const agents = [t.listing_agent, t.buying_agent].filter(Boolean);
            return agents.some((a: string) => input.agentFilter!.includes(a));
          });
        }

        const excelData = {
          sheets: [
            {
              name: 'Summary',
              data: [
                ['Report Title', input.title],
                ['Period', `${input.startDate} to ${input.endDate}`],
                ['Generated', new Date().toISOString()],
                ['Total Transactions', filtered.length],
                ['Total Volume', filtered.reduce((sum, t) => sum + (t.listing_price || 0), 0)],
                ['Total Commission', filtered.reduce((sum, t) => sum + (t.total_commission || 0), 0)],
              ],
            },
            {
              name: 'Transactions',
              data: filtered.map((t) => [
                t.loop_name,
                t.loop_status,
                t.listing_price,
                t.total_commission,
                t.closing_date,
                [t.listing_agent, t.buying_agent].filter(Boolean).join(', '),
              ]),
            },
          ],
        };

        await logAuditEvent({
          tenantId: ctx.user.tenantId,
          adminId: ctx.user.id,
          adminName: ctx.user.email || 'Unknown',
          action: 'user_created',
          targetType: 'system',
          targetName: `Excel Export: ${input.title}`,
          details: `Generated Excel export for ${filtered.length} transactions`,
        });

        return {
          success: true,
          reportId: `excel_${Date.now()}`,
          fileName: `${input.title}_${new Date().toISOString().split('T')[0]}.xlsx`,
          excelData,
        };
      } catch (error) {
        console.error('Generate Excel error:', error);
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to generate Excel export' });
      }
    }),

  /**
   * Priority 4.3: Get Report Templates
   */
  getReportTemplates: protectedProcedure.query(async () => {
    return [
      {
        id: 'commission_report',
        name: 'Commission Report',
        description: 'Detailed commission breakdown by agent',
        metrics: ['totalCommission', 'agentCommission', 'companyDollar', 'closingRate'],
      },
      {
        id: 'financial_summary',
        name: 'Financial Summary',
        description: 'Overall financial metrics and trends',
        metrics: ['totalVolume', 'totalCommission', 'averagePrice', 'closingRate'],
      },
      {
        id: 'agent_leaderboard',
        name: 'Agent Leaderboard',
        description: 'Agent performance rankings',
        metrics: ['totalTransactions', 'totalVolume', 'closingRate', 'daysToClose'],
      },
      {
        id: 'pipeline_analysis',
        name: 'Pipeline Analysis',
        description: 'Pipeline status and trends',
        metrics: ['pipelineStatus', 'activeListings', 'underContract', 'closed'],
      },
    ];
  }),

  /**
   * getAgents — distinct agent names for the "select specific agents to
   * include" checkbox list. There's no dedicated agents table; agent names
   * are free-text on loops.listing_agent/buying_agent, same as everywhere
   * else in the app, so `id` is just the name itself.
   */
  getAgents: protectedProcedure.query(async ({ ctx }) => {
    try {
      const supabase = getSupabaseAdmin();
      const { data, error } = await supabase
        .from('loops')
        .select('listing_agent, buying_agent')
        .eq('tenant_id', ctx.user.tenantId);
      if (error) throw new Error(error.message);

      const names = new Set<string>();
      for (const row of data ?? []) {
        if (row.listing_agent) names.add(row.listing_agent);
        if (row.buying_agent) names.add(row.buying_agent);
      }

      return Array.from(names)
        .sort()
        .map((name) => ({ id: name, name }));
    } catch (error) {
      console.error('Get agents error:', error);
      if (error instanceof TRPCError) throw error;
      throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to fetch agents' });
    }
  }),

  /**
   * Scheduled/recurring emailed reports — deliberately NOT implemented.
   *
   * This used to return `success: true` and log an audit event without
   * persisting anything anywhere (no table backed it, before or after the
   * Postgres migration) - a broker could fill out the form, see "scheduled
   * successfully," and believe a recurring email was now going out. Nothing
   * was ever stored and nothing would ever run.
   *
   * Building this for real needs a `schedules` table AND two subsystems that
   * don't exist anywhere in this codebase: a recurring job runner and an
   * email-sending pipeline (no SMTP client, no nodemailer, nothing). That's
   * a deliberate, scoped-out decision (see commission/reporting audit) - not
   * something to half-build here. This procedure now fails honestly instead
   * of lying, so the frontend's existing onError handler surfaces the truth.
   */
  scheduleReport: protectedProcedure
    .input(
      z.object({
        name: z.string(),
        frequency: z.enum(['daily', 'weekly', 'monthly']),
        dayOfWeek: z.number().optional(),
        dayOfMonth: z.number().optional(),
        recipients: z.array(z.string()),
        reportConfig: z.object({
          title: z.string(),
          metrics: z.array(z.string()),
          agentFilter: z.array(z.string()).optional(),
        }),
      })
    )
    .mutation(async () => {
      throw new TRPCError({
        code: 'NOT_IMPLEMENTED',
        message: "Scheduled reports aren't available yet - check back in a future update.",
      });
    }),
});
