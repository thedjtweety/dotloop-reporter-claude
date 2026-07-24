import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, protectedProcedure, router } from "./_core/trpc";
import { z } from "zod";
import { getSupabaseAdmin } from './lib/supabase';
import { validateTransactionBatch } from './transactionValidator';
import { TRPCError } from '@trpc/server';
import { adminRouter } from './adminRouter';
import { auditLogRouter } from './auditLogRouter';
import { dotloopOAuthRouter } from './dotloopOAuthRouter';
import { commissionRecalculationRouter } from './routers/commission-recalculation';
import { brandingRouter } from './routers/branding';
import { cdaBuilderRouter } from './routers/cda-builder';
import { healthRouter } from './healthRouter';
import { uploadsRouter } from './routers/uploads';
import { commissionManagementRouter } from './routers/commissionManagementRouter';
import { reportingRouter } from './routers/reportingRouter';
import {
  createUpload,
  getUserUploads,
  createTransactions,
  getTransactionsByUploadId,
  deleteUpload,
} from "./uploadDb";

export const appRouter = router({
    // if you need to use socket.io, read and register route in server/_core/index.ts, all api should start with '/api/' so that the gateway can route correctly
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return {
        success: true,
      } as const;
    }),
  }),

  uploads: router({
    // Get all uploads for the current tenant
    list: protectedProcedure.query(async ({ ctx }) => {
      return await getUserUploads(ctx.user.tenantId);
    }),

    // Create a new upload with transactions
    create: protectedProcedure
      .input(
        z.object({
          fileName: z.string(),
          transactions: z.array(z.any()),
          fileSize: z.number().optional(),
          validationTimeMs: z.number().optional(),
          parsingTimeMs: z.number().optional(),
          uploadTimeMs: z.number().optional(),
          totalTimeMs: z.number().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        // Rate limiting: prevent single user from uploading too many files
        const { globalRateLimiter } = await import('./lib/rate-limiter');
        const rateLimitKey = `upload:${ctx.user.id}`;

        if (!globalRateLimiter.isAllowed(rateLimitKey)) {
          const resetTime = new Date(globalRateLimiter.getResetTime(rateLimitKey));
          throw new TRPCError({
            code: 'TOO_MANY_REQUESTS',
            message: `Rate limit exceeded. Maximum 100 uploads per minute. Resets at ${resetTime.toISOString()}`,
          });
        }

        const tenantId = ctx.user.tenantId;

        // Create upload record
        const uploadId = await createUpload({
          tenantId,
          userId: ctx.user.id,
          fileName: input.fileName,
          recordCount: input.transactions.length,
          fileSize: input.fileSize ?? null,
          validationTimeMs: input.validationTimeMs ?? null,
          parsingTimeMs: input.parsingTimeMs ?? null,
          uploadTimeMs: input.uploadTimeMs ?? null,
          totalTimeMs: input.totalTimeMs ?? null,
          status: 'success',
        });

        // Prepare transactions for bulk insert
        const transactionsToInsert = input.transactions.map((t: any) => ({
          tenantId,
          uploadId,
          loopId: t.loopId || null,
          loopViewUrl: t.loopViewUrl || null,
          loopName: t.loopName || null,
          loopStatus: t.loopStatus || null,
          createdDate: t.createdDate || null,
          closingDate: t.closingDate || null,
          listingDate: t.listingDate || null,
          offerDate: t.offerDate || null,
          address: t.address || null,
          price: t.price || 0,
          propertyType: t.propertyType || null,
          bedrooms: t.bedrooms || 0,
          bathrooms: t.bathrooms || 0,
          squareFootage: t.squareFootage || 0,
          city: t.city || null,
          state: t.state || null,
          county: t.county || null,
          leadSource: t.leadSource || null,
          agents: t.agents || null,
          earnestMoney: t.earnestMoney || 0,
          salePrice: t.salePrice || 0,
          commissionRate: t.commissionRate || 0,
          commissionTotal: t.commissionTotal || 0,
          buySideCommission: t.buySideCommission || 0,
          sellSideCommission: t.sellSideCommission || 0,
          companyDollar: t.companyDollar || 0,
          referralSource: t.referralSource || null,
          referralPercentage: t.referralPercentage || 0,
          complianceStatus: t.complianceStatus || null,
          tags: t.tags ? JSON.stringify(t.tags) : null,
          originalPrice: t.originalPrice || 0,
          yearBuilt: t.yearBuilt || 0,
          lotSize: t.lotSize || 0,
        }));

        // Validate transactions before insertion
        const validationResult = validateTransactionBatch(transactionsToInsert);
        if (!validationResult.valid && validationResult.errors) {
          // If validation fails, delete the upload record to keep database clean
          await getSupabaseAdmin().from('uploads').delete().eq('id', uploadId);

          const errorSummary = validationResult.errors.slice(0, 5).join('; ');
          const moreErrors = validationResult.errors.length > 5 ? ` (and ${validationResult.errors.length - 5} more errors)` : '';
          throw new Error(`Data validation failed: ${errorSummary}${moreErrors}`);
        }

        // Bulk insert transactions
        try {
          await createTransactions(validationResult.validData || transactionsToInsert);
        } catch (error) {
          // If transaction insertion fails, delete the upload record to keep database clean
          await getSupabaseAdmin().from('uploads').delete().eq('id', uploadId);

          const errorMsg = error instanceof Error ? error.message : String(error);
          console.error('Transaction insertion failed:', errorMsg);
          throw new Error(
            `Failed to save transaction data: ${errorMsg}. ` +
            `This typically happens with very large files. Please try uploading a smaller CSV file or contact support.`
          );
        }

        return { uploadId, recordCount: input.transactions.length };
      }),

    // Get transactions for a specific upload
    getTransactions: protectedProcedure
      .input(z.object({ uploadId: z.string() }))
      .query(async ({ ctx, input }) => {
        const dbTransactions = await getTransactionsByUploadId(
          input.uploadId,
          ctx.user.tenantId
        );

        // Convert back to DotloopRecord format
        return dbTransactions.map((t: any) => ({
          loopId: t.dotloop_loop_id || "",
          loopViewUrl: t.view_url || "",
          loopName: t.loop_name || "",
          loopStatus: t.loop_status || "",
          createdDate: t.created_at_dotloop || "",
          closingDate: t.closing_date || "",
          listingDate: t.listing_date || "",
          offerDate: t.offer_date || "",
          address: t.address || "",
          price: t.listing_price || 0,
          propertyType: t.property_type || "",
          bedrooms: t.bedrooms || 0,
          bathrooms: t.bathrooms || 0,
          squareFootage: t.square_footage || 0,
          city: t.city || "",
          state: t.state || "",
          county: t.county || "",
          leadSource: "",
          agents: [t.listing_agent, t.buying_agent].filter(Boolean).join(', '),
          earnestMoney: t.earnest_money || 0,
          salePrice: t.sale_price || 0,
          commissionRate: t.commission_rate || 0,
          commissionTotal: t.total_commission || 0,
          buySideCommission: t.commission_buy_side || 0,
          sellSideCommission: t.commission_sell_side || 0,
          companyDollar: 0,
          referralSource: t.referral_source || "",
          referralPercentage: t.referral_pct || 0,
          complianceStatus: t.compliance_status || "",
          tags: t.tags ? [t.tags] : [],
          originalPrice: t.original_price || 0,
          yearBuilt: t.year_built || 0,
          lotSize: t.lot_size || 0,
        }));
      }),

    // Delete an upload
    delete: protectedProcedure
      .input(z.object({ uploadId: z.string() }))
      .mutation(async ({ ctx, input }) => {
        await deleteUpload(input.uploadId, ctx.user.tenantId);
        return { success: true };
      }),
  }),

  admin: adminRouter,
  auditLogs: auditLogRouter,
  commission: commissionManagementRouter,
  reporting: reportingRouter,
  dotloopOAuth: dotloopOAuthRouter,
  dotloopConnections: dotloopOAuthRouter, // Alias for backward compatibility
  commissionRecalculation: commissionRecalculationRouter,
  uploadHistory: uploadsRouter,
  health: healthRouter,
  branding: brandingRouter,
  cdaBuilder: cdaBuilderRouter,
});

export type AppRouter = typeof appRouter;
