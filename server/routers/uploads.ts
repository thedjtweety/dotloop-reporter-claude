import { z } from 'zod';
import { protectedProcedure, router } from '../_core/trpc';
import { getSupabaseAdmin } from '../lib/supabase';

/**
 * Upload History & Comparison Router
 *
 * Handles:
 * - Retrieving upload history for a tenant
 * - Comparing two uploads side-by-side
 * - Calculating transaction differences
 * - Re-using data from previous uploads
 */

export const uploadsRouter = router({
  /**
   * Get all uploads for the current tenant
   * Returns upload metadata and transaction counts
   */
  getHistory: protectedProcedure
    .query(async ({ ctx }) => {
      try {
        const supabase = getSupabaseAdmin();
        const { data: uploadList, error } = await supabase
          .from('uploads')
          .select('*')
          .eq('tenant_id', ctx.user.tenantId)
          .order('uploaded_at', { ascending: false })
          .limit(100);

        if (error) {
          return { success: false, error: error.message, uploads: [] };
        }

        const enrichedUploads = (uploadList ?? []).map((upload) => ({
          ...upload,
          transactionCount: upload.record_count || 0,
          uploadedAtFormatted: new Date(upload.uploaded_at).toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          }),
        }));

        return { success: true, uploads: enrichedUploads };
      } catch (error) {
        console.error('[Upload History Error]', error);
        return {
          success: false,
          error: error instanceof Error ? error.message : 'Failed to retrieve upload history',
          uploads: [],
        };
      }
    }),

  /**
   * Get detailed transaction data for a specific upload
   */
  getUploadTransactions: protectedProcedure
    .input(z.object({ uploadId: z.string() }))
    .query(async ({ ctx, input }) => {
      try {
        const supabase = getSupabaseAdmin();
        const { data: upload, error: uploadError } = await supabase
          .from('uploads')
          .select('*')
          .eq('id', input.uploadId)
          .eq('tenant_id', ctx.user.tenantId)
          .maybeSingle();

        if (uploadError || !upload) {
          return { success: false, error: 'Upload not found', transactions: [] };
        }

        const { data: transactionList, error } = await supabase
          .from('loops')
          .select('*')
          .eq('upload_id', input.uploadId);

        if (error) {
          return { success: false, error: error.message, transactions: [] };
        }

        return {
          success: true,
          upload,
          transactions: transactionList ?? [],
          transactionCount: transactionList?.length ?? 0,
        };
      } catch (error) {
        console.error('[Get Upload Transactions Error]', error);
        return {
          success: false,
          error: error instanceof Error ? error.message : 'Failed to retrieve transactions',
          transactions: [],
        };
      }
    }),

  /**
   * Compare two uploads and return differences
   */
  compareUploads: protectedProcedure
    .input(
      z.object({
        uploadId1: z.string().describe('First upload ID (older)'),
        uploadId2: z.string().describe('Second upload ID (newer)'),
      })
    )
    .query(async ({ ctx, input }) => {
      try {
        const supabase = getSupabaseAdmin();

        const [{ data: upload1 }, { data: upload2 }] = await Promise.all([
          supabase.from('uploads').select('*').eq('id', input.uploadId1).eq('tenant_id', ctx.user.tenantId).maybeSingle(),
          supabase.from('uploads').select('*').eq('id', input.uploadId2).eq('tenant_id', ctx.user.tenantId).maybeSingle(),
        ]);

        if (!upload1 || !upload2) {
          return { success: false, error: 'One or both uploads not found', comparison: null };
        }

        const [{ data: transactions1 }, { data: transactions2 }] = await Promise.all([
          supabase.from('loops').select('*').eq('upload_id', input.uploadId1),
          supabase.from('loops').select('*').eq('upload_id', input.uploadId2),
        ]);

        const list1 = transactions1 ?? [];
        const list2 = transactions2 ?? [];

        // Create maps for easy lookup
        const map1 = new Map(list1.map((t) => [t.dotloop_loop_id || t.address, t]));
        const map2 = new Map(list2.map((t) => [t.dotloop_loop_id || t.address, t]));

        // Calculate differences
        const newTransactions: typeof list2 = [];
        const deletedTransactions: typeof list1 = [];
        const modifiedTransactions: Array<{
          before: typeof list1[0];
          after: typeof list2[0];
          changedFields: string[];
        }> = [];

        Array.from(map2.entries()).forEach(([key, trans2]) => {
          const trans1 = map1.get(key);
          if (!trans1) {
            newTransactions.push(trans2);
          } else {
            const modified = JSON.stringify(trans1) !== JSON.stringify(trans2);
            if (modified) {
              modifiedTransactions.push({
                before: trans1,
                after: trans2,
                changedFields: findChangedFields(trans1, trans2),
              });
            }
          }
        });

        Array.from(map1.entries()).forEach(([key, trans1]) => {
          if (!map2.has(key)) {
            deletedTransactions.push(trans1);
          }
        });

        return {
          success: true,
          comparison: {
            upload1: {
              id: upload1.id,
              fileName: upload1.file_name,
              uploadedAt: upload1.uploaded_at,
              recordCount: upload1.record_count,
            },
            upload2: {
              id: upload2.id,
              fileName: upload2.file_name,
              uploadedAt: upload2.uploaded_at,
              recordCount: upload2.record_count,
            },
            statistics: {
              totalTransactions1: list1.length,
              totalTransactions2: list2.length,
              newCount: newTransactions.length,
              deletedCount: deletedTransactions.length,
              modifiedCount: modifiedTransactions.length,
              unchangedCount: list1.length - deletedTransactions.length - modifiedTransactions.length,
            },
            newTransactions,
            deletedTransactions,
            modifiedTransactions,
          },
        };
      } catch (error) {
        console.error('[Compare Uploads Error]', error);
        return {
          success: false,
          error: error instanceof Error ? error.message : 'Failed to compare uploads',
          comparison: null,
        };
      }
    }),

  /**
   * Re-use data from a previous upload
   * Loads all transactions from a previous upload into the current session
   */
  reuseUpload: protectedProcedure
    .input(z.object({ uploadId: z.string() }))
    .query(async ({ ctx, input }) => {
      try {
        const supabase = getSupabaseAdmin();
        const { data: upload, error: uploadError } = await supabase
          .from('uploads')
          .select('*')
          .eq('id', input.uploadId)
          .eq('tenant_id', ctx.user.tenantId)
          .maybeSingle();

        if (uploadError || !upload) {
          return { success: false, error: 'Upload not found', transactions: [] };
        }

        const { data: transactionList, error } = await supabase
          .from('loops')
          .select('*')
          .eq('upload_id', input.uploadId);

        if (error) {
          return { success: false, error: error.message, transactions: [] };
        }

        return {
          success: true,
          message: `Loaded ${transactionList?.length ?? 0} transactions from "${upload.file_name}"`,
          upload: {
            id: upload.id,
            fileName: upload.file_name,
            uploadedAt: upload.uploaded_at,
            recordCount: upload.record_count,
          },
          transactions: transactionList ?? [],
          transactionCount: transactionList?.length ?? 0,
        };
      } catch (error) {
        console.error('[Re-use Upload Error]', error);
        return {
          success: false,
          error: error instanceof Error ? error.message : 'Failed to re-use upload',
          transactions: [],
        };
      }
    }),
});

/**
 * Helper function to find which fields changed between two transaction records
 */
function findChangedFields(before: any, after: any): string[] {
  const changed: string[] = [];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);

  Array.from(keys).forEach((key) => {
    if (before[key] !== after[key]) {
      changed.push(key);
    }
  });

  return changed;
}
