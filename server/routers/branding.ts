import { z } from 'zod';
import { protectedProcedure, router } from '../_core/trpc';
import { storagePut } from '../storage';
import { TRPCError } from '@trpc/server';
import { getSupabaseAdmin } from '../lib/supabase';

/**
 * Brokerage branding settings — stored as jsonb on tenants.settings rather
 * than a dedicated table (small, single-row-per-tenant config).
 */
interface BrandingSettings {
  brokerageName: string;
  tagline?: string;
  address?: string;
  phone?: string;
  licenseNumber?: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  logoUrl?: string;
  logoFileName?: string;
  updatedAt: string;
}

export const brandingRouter = router({
  // Get branding for current tenant
  getBranding: protectedProcedure.query(async ({ ctx }) => {
    try {
      if (!ctx.user?.id) throw new TRPCError({ code: 'UNAUTHORIZED' });
      const supabase = getSupabaseAdmin();

      const { data, error } = await supabase
        .from('tenants')
        .select('settings')
        .eq('id', ctx.user.tenantId)
        .single();
      if (error) throw error;

      return (data?.settings as BrandingSettings | null) ?? null;
    } catch (error) {
      console.error('Error fetching branding:', error);
      throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to fetch branding' });
    }
  }),

  // Update branding settings
  updateBranding: protectedProcedure
    .input(
      z.object({
        brokerageName: z.string().min(1, 'Brokerage name is required'),
        tagline: z.string().optional(),
        address: z.string().optional(),
        phone: z.string().optional(),
        licenseNumber: z.string().optional(),
        primaryColor: z.string().regex(/^#[0-9A-F]{6}$/i, 'Invalid color format'),
        secondaryColor: z.string().regex(/^#[0-9A-F]{6}$/i, 'Invalid color format'),
        accentColor: z.string().regex(/^#[0-9A-F]{6}$/i, 'Invalid color format'),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        if (!ctx.user?.id) throw new TRPCError({ code: 'UNAUTHORIZED' });
        const supabase = getSupabaseAdmin();

        const { data: existing } = await supabase
          .from('tenants')
          .select('settings')
          .eq('id', ctx.user.tenantId)
          .single();

        const settings: BrandingSettings = {
          ...(existing?.settings as BrandingSettings | null),
          ...input,
          updatedAt: new Date().toISOString(),
        };

        const { error } = await supabase
          .from('tenants')
          .update({ settings, updated_at: new Date().toISOString() })
          .eq('id', ctx.user.tenantId);
        if (error) throw error;

        return { success: true };
      } catch (error) {
        console.error('Error updating branding:', error);
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to update branding' });
      }
    }),

  // Upload logo — accepts base64-encoded file content so it survives tRPC serialization
  uploadLogo: protectedProcedure
    .input(
      z.object({
        base64: z.string().min(1),
        mimeType: z.string().min(1),
        originalName: z.string().min(1),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        if (!ctx.user?.id) throw new TRPCError({ code: 'UNAUTHORIZED' });
        const supabase = getSupabaseAdmin();

        const ext = input.originalName.split('.').pop() ?? 'png';
        const fileName = `branding-logo-${ctx.user.tenantId}-${Date.now()}.${ext}`;
        const buffer = Buffer.from(input.base64, 'base64');

        const { url } = await storagePut(
          `branding/${fileName}`,
          buffer,
          input.mimeType
        );

        const { data: existing } = await supabase
          .from('tenants')
          .select('settings')
          .eq('id', ctx.user.tenantId)
          .single();

        const settings: BrandingSettings = {
          brokerageName: 'My Brokerage',
          primaryColor: '#10b981',
          secondaryColor: '#3b82f6',
          accentColor: '#8b5cf6',
          ...(existing?.settings as BrandingSettings | null),
          logoUrl: url,
          logoFileName: fileName,
          updatedAt: new Date().toISOString(),
        };

        const { error } = await supabase
          .from('tenants')
          .update({ settings, updated_at: new Date().toISOString() })
          .eq('id', ctx.user.tenantId);
        if (error) throw error;

        return { url, fileName };
      } catch (error) {
        console.error('Error uploading logo:', error);
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to upload logo' });
      }
    }),
});
