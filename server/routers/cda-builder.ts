import { z } from 'zod';
import { protectedProcedure, router } from '../_core/trpc';
import { storagePut, storageGet } from '../storage';
import { TRPCError } from '@trpc/server';
import { generateCdaPdf } from '../services/cda-pdf-generator';
import { getSupabaseAdmin } from '../lib/supabase';

function toCdaDocument(row: any) {
  return {
    id: row.id,
    documentName: row.document_name,
    description: row.description,
    transactionId: row.transaction_id,
    loopName: row.loop_name,
    closingCompany: row.closing_company,
    closingOfficer: row.closing_officer,
    propertyAddress: row.property_address,
    salePrice: row.sale_price != null ? Number(row.sale_price) : null,
    closingDate: row.closing_date,
    totalCommissionRate: row.total_commission_rate != null ? Number(row.total_commission_rate) : null,
    listingSide: row.listing_side != null ? Number(row.listing_side) : null,
    buyingSide: row.buying_side != null ? Number(row.buying_side) : null,
    referralFee: row.referral_fee != null ? Number(row.referral_fee) : null,
    franchiseFee: row.franchise_fee != null ? Number(row.franchise_fee) : null,
    listingAgentSplit: row.listing_agent_split != null ? Number(row.listing_agent_split) : null,
    buyingAgentSplit: row.buying_agent_split != null ? Number(row.buying_agent_split) : null,
    agentsData: row.agents_data,
    deductions: row.deductions,
    disbursementInstructions: row.disbursement_instructions,
    pdfUrl: row.pdf_url,
    pdfFileName: row.pdf_file_name,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const cdaBuilderRouter = router({
  // Generate and save CDA PDF
  generatePdf: protectedProcedure
    .input(
      z.object({
        formData: z.object({
          titleCompany: z.string(),
          closerName: z.string(),
          phone: z.string(),
          email: z.string(),
          fileNumber: z.string(),
          transactionType: z.string(),
          propertyAddress: z.string(),
          city: z.string(),
          state: z.string(),
          zipCode: z.string(),
          county: z.string(),
          mlsNumber: z.string(),
          salePrice: z.number(),
          closingDate: z.string(),
          contractDate: z.string(),
          buyerName: z.string(),
          sellerName: z.string(),
          totalCommissionRate: z.number(),
          listingSide: z.number(),
          buyingSide: z.number(),
          referralFee: z.number(),
          referralAppliesto: z.string(),
          franchiseFee: z.number(),
          listingAgentSplit: z.number(),
          buyingAgentSplit: z.number(),
          disbursementInstructions: z.string(),
          notes: z.string(),
        }),
        agents: z.array(
          z.object({
            role: z.string(),
            name: z.string(),
            legalEntity: z.string(),
            company: z.string(),
            licenseNumber: z.string(),
            tinSsn: z.string(),
            phone: z.string(),
            email: z.string(),
          })
        ),
        deductions: z.array(
          z.object({
            id: z.string(),
            description: z.string(),
            amount: z.number(),
            side: z.string(),
            type: z.string(),
          })
        ),
        waterfall: z.object({
          gci: z.number(),
          listingSide: z.number(),
          buyingSide: z.number(),
          referralAmount: z.number(),
          franchiseAmount: z.number(),
          listingAgentGross: z.number(),
          listingBrokerGross: z.number(),
          buyingAgentGross: z.number(),
          buyingBrokerGross: z.number(),
          totalDeductions: z.number(),
          listingAgentNet: z.number(),
          buyingAgentNet: z.number(),
        }),
        branding: z.object({
          brokerageName: z.string(),
          tagline: z.string().optional(),
          logoUrl: z.string().optional(),
          primaryColor: z.string(),
          secondaryColor: z.string(),
          accentColor: z.string(),
        }).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        if (!ctx.user?.id) throw new TRPCError({ code: 'UNAUTHORIZED' });
        const supabase = getSupabaseAdmin();
        const tenantId = ctx.user.tenantId;

        // Generate PDF
        const pdfBuffer = await generateCdaPdf(input.formData, input.agents, input.waterfall, input.branding);

        // Upload to S3
        const fileName = `cda-${tenantId}-${Date.now()}.pdf`;
        const { url } = await storagePut(
          `cda-documents/${fileName}`,
          pdfBuffer,
          'application/pdf'
        );

        // Save CDA document record
        const now = new Date().toISOString();
        const { data, error } = await supabase
          .from('cda_documents')
          .insert({
            tenant_id: tenantId,
            document_name: `${input.formData.propertyAddress} - ${input.formData.closingDate}`,
            description: `CDA for ${input.formData.buyerName} / ${input.formData.sellerName}`,
            closing_company: input.formData.titleCompany,
            closing_officer: input.formData.closerName,
            property_address: input.formData.propertyAddress,
            sale_price: input.formData.salePrice,
            closing_date: input.formData.closingDate,
            total_commission_rate: input.formData.totalCommissionRate,
            listing_side: input.formData.listingSide,
            buying_side: input.formData.buyingSide,
            referral_fee: input.formData.referralFee,
            franchise_fee: input.formData.franchiseFee,
            listing_agent_split: input.formData.listingAgentSplit,
            buying_agent_split: input.formData.buyingAgentSplit,
            agents_data: input.agents,
            deductions: input.deductions,
            disbursement_instructions: input.formData.disbursementInstructions,
            pdf_url: url,
            pdf_file_name: fileName,
            status: 'generated',
            created_by: ctx.user.id,
            created_at: now,
            updated_at: now,
          })
          .select('id')
          .single();
        if (error || !data) throw new Error(error?.message ?? 'Insert failed');

        return { url, cdaId: data.id, fileName };
      } catch (error) {
        console.error('Error generating CDA PDF:', error);
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to generate CDA PDF' });
      }
    }),

  // Get CDA documents
  getCDADocuments: protectedProcedure.query(async ({ ctx }) => {
    try {
      if (!ctx.user?.id) throw new TRPCError({ code: 'UNAUTHORIZED' });
      const supabase = getSupabaseAdmin();

      const { data, error } = await supabase
        .from('cda_documents')
        .select('*')
        .eq('tenant_id', ctx.user.tenantId)
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;

      return (data ?? []).map(toCdaDocument);
    } catch (error) {
      console.error('Error fetching CDA documents:', error);
      throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to fetch CDA documents' });
    }
  }),

  // Delete CDA document
  deleteCDADocument: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      try {
        if (!ctx.user?.id) throw new TRPCError({ code: 'UNAUTHORIZED' });
        const supabase = getSupabaseAdmin();

        const { data: doc } = await supabase
          .from('cda_documents')
          .select('id')
          .eq('id', input.id)
          .eq('tenant_id', ctx.user.tenantId)
          .maybeSingle();
        if (!doc) throw new TRPCError({ code: 'NOT_FOUND', message: 'Document not found' });

        const { error } = await supabase.from('cda_documents').delete().eq('id', input.id).eq('tenant_id', ctx.user.tenantId);
        if (error) throw error;

        return { success: true };
      } catch (error) {
        console.error('Error deleting CDA document:', error);
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to delete CDA document' });
      }
    }),

  // Download CDA document
  // pdf_url is stored at generation time but the CDA bucket is private, so a
  // stored URL is a short-lived signed URL that goes stale - always mint a
  // fresh one here from the file name rather than trusting the stored value.
  downloadCDADocument: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      try {
        if (!ctx.user?.id) throw new TRPCError({ code: 'UNAUTHORIZED' });
        const supabase = getSupabaseAdmin();

        const { data: doc } = await supabase
          .from('cda_documents')
          .select('pdf_file_name')
          .eq('id', input.id)
          .eq('tenant_id', ctx.user.tenantId)
          .maybeSingle();
        if (!doc || !doc.pdf_file_name) throw new TRPCError({ code: 'NOT_FOUND', message: 'Document not found' });

        const { url } = await storageGet(`cda-documents/${doc.pdf_file_name}`);
        return { pdfUrl: url };
      } catch (error) {
        console.error('Error downloading CDA document:', error);
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to download CDA document' });
      }
    }),
});
