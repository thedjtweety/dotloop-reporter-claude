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
   * getReports — history of previously generated reports.
   *
   * A `generated_reports` table doesn't exist yet; it will be created in Phase
   * 5 alongside real PDF generation. For now we return an empty array so the
   * Report History tab renders cleanly instead of crashing on mount.
   */
  getReports: protectedProcedure.query(async () => {
    return [] as Array<{
      id: string;
      name: string;
      type: string;
      createdAt: string;
      size: number;
      downloadUrl: string | null;
    }>;
  }),

  /**
   * generateReport — unified entry point called by ReportingComplete.tsx.
   *
   * Accepts { template, format, dateRange, agentIds? } and dispatches to the
   * real format-specific procedure. In Phase 5 this will also persist the
   * result to a generated_reports table so it shows up in Report History.
   */
  generateReport: protectedProcedure
    .input(
      z.object({
        template: z.string(),
        format: z.enum(['pdf', 'excel']),
        dateRange: z.number(), // days
        agentIds: z.array(z.string()).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const supabase = getSupabaseAdmin();
      const now = new Date();
      const startDate = new Date(now.getTime() - input.dateRange * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);
      const endDate = now.toISOString().slice(0, 10);

      const title = `${input.template.replace(/_/g, ' ')} — ${startDate} to ${endDate}`;

      const { data: txs, error } = await supabase
        .from('loops')
        .select('*')
        .eq('tenant_id', ctx.user.tenantId)
        .gte('closing_date', startDate)
        .lte('closing_date', endDate);
      if (error) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: error.message });

      let rows = txs ?? [];
      if (input.agentIds && input.agentIds.length > 0) {
        rows = rows.filter((t) => {
          const agents = [t.listing_agent, t.buying_agent].filter(Boolean);
          return agents.some((a: string) => input.agentIds!.includes(a));
        });
      }

      if (input.format === 'excel') {
        // Build a real XLSX buffer using the xlsx package
        const XLSX = await import('xlsx');
        const summaryRows = [
          ['Report Title', title],
          ['Period', `${startDate} to ${endDate}`],
          ['Generated', now.toISOString()],
          ['Total Transactions', rows.length],
          ['Total Volume', rows.reduce((s, t) => s + (t.listing_price || 0), 0)],
          ['Total Commission', rows.reduce((s, t) => s + (t.total_commission || 0), 0)],
        ];
        const txRows = [
          ['Loop Name', 'Status', 'Listing Price', 'Total Commission', 'Closing Date', 'Agents'],
          ...rows.map((t) => [
            t.loop_name,
            t.loop_status,
            t.listing_price,
            t.total_commission,
            t.closing_date,
            [t.listing_agent, t.buying_agent].filter(Boolean).join(', '),
          ]),
        ];
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summaryRows), 'Summary');
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(txRows), 'Transactions');
        const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

        await logAuditEvent({
          tenantId: ctx.user.tenantId,
          adminId: ctx.user.id,
          adminName: ctx.user.email || 'Unknown',
          action: 'data_exported',
          targetType: 'system',
          targetName: `Excel: ${title}`,
          details: `Generated Excel report for ${rows.length} transactions`,
        });

        return {
          format: 'excel' as const,
          fileName: `${title}.xlsx`,
          data: buffer.toString('base64'),
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        };
      }

      // PDF — build a real PDF using pdf-lib (same pattern as cda-pdf-generator.ts)
      const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
      const pdfDoc = await PDFDocument.create();
      const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      const page = pdfDoc.addPage([612, 792]);
      const { width, height } = page.getSize();
      let y = height - 60;

      const drawText = (text: string, x: number, yPos: number, size = 10, bold = false) => {
        page.drawText(String(text ?? ''), { x, y: yPos, size, font: bold ? boldFont : font, color: rgb(0.1, 0.1, 0.1) });
      };

      // Header
      page.drawRectangle({ x: 0, y: height - 80, width, height: 80, color: rgb(0.12, 0.23, 0.37) });
      drawText(title, 40, height - 35, 14, true);
      page.drawText('Dotloop Reporter', { x: 40, y: height - 55, size: 10, font, color: rgb(0.8, 0.8, 0.8) });
      page.drawText(`Generated ${now.toLocaleDateString()}`, { x: 40, y: height - 70, size: 9, font, color: rgb(0.7, 0.7, 0.7) });

      y = height - 110;

      // Summary metrics
      const totalVolume = rows.reduce((s, t) => s + (t.listing_price || 0), 0);
      const totalCommission = rows.reduce((s, t) => s + (t.total_commission || 0), 0);
      const closedCount = rows.filter((t) =>
        t.loop_status?.toLowerCase().includes('closed') || t.loop_status?.toLowerCase().includes('sold')
      ).length;

      const metrics = [
        ['Total Transactions', rows.length],
        ['Total Volume', `$${totalVolume.toLocaleString()}`],
        ['Total Commission', `$${totalCommission.toLocaleString()}`],
        ['Closed Deals', closedCount],
        ['Period', `${startDate} to ${endDate}`],
      ];

      drawText('Summary', 40, y, 12, true);
      y -= 20;

      for (const [label, value] of metrics) {
        drawText(`${label}:`, 40, y, 10, true);
        drawText(String(value), 220, y, 10);
        y -= 18;
      }

      y -= 20;

      // Transaction table header
      drawText('Transactions', 40, y, 12, true);
      y -= 20;
      page.drawRectangle({ x: 30, y: y - 4, width: width - 60, height: 18, color: rgb(0.9, 0.93, 0.96) });
      const cols = [40, 200, 320, 420, 520];
      const headers = ['Loop Name', 'Status', 'Price', 'Commission', 'Date'];
      headers.forEach((h, i) => drawText(h, cols[i], y, 9, true));
      y -= 20;

      for (const t of rows.slice(0, 30)) {
        if (y < 60) break;
        const rowData = [
          (t.loop_name || '').slice(0, 22),
          (t.loop_status || '').slice(0, 14),
          t.listing_price ? `$${Number(t.listing_price).toLocaleString()}` : '--',
          t.total_commission ? `$${Number(t.total_commission).toLocaleString()}` : '--',
          t.closing_date ? String(t.closing_date).slice(0, 10) : '--',
        ];
        rowData.forEach((v, i) => drawText(v, cols[i], y, 8));
        y -= 16;
      }

      if (rows.length > 30) {
        drawText(`... and ${rows.length - 30} more transactions`, 40, y - 8, 9);
      }

      const pdfBytes = await pdfDoc.save();
      const buffer = Buffer.from(pdfBytes);

      await logAuditEvent({
        tenantId: ctx.user.tenantId,
        adminId: ctx.user.id,
        adminName: ctx.user.email || 'Unknown',
        action: 'data_exported',
        targetType: 'system',
        targetName: `PDF: ${title}`,
        details: `Generated PDF report for ${rows.length} transactions`,
      });

      return {
        format: 'pdf' as const,
        fileName: `${title}.pdf`,
        data: buffer.toString('base64'),
        mimeType: 'application/pdf',
      };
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
