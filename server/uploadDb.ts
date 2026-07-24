import { getSupabaseAdmin } from './lib/supabase';

export interface InsertUpload {
  tenantId: string;
  userId: string;
  fileName: string;
  recordCount: number;
  fileSize?: number | null;
  validationTimeMs?: number | null;
  parsingTimeMs?: number | null;
  uploadTimeMs?: number | null;
  totalTimeMs?: number | null;
  status: 'success' | 'failed' | 'partial';
}

export interface InsertTransaction {
  tenantId: string;
  uploadId: string;
  loopId?: string | null;
  loopViewUrl?: string | null;
  loopName?: string | null;
  loopStatus?: string | null;
  createdDate?: string | null;
  closingDate?: string | null;
  listingDate?: string | null;
  offerDate?: string | null;
  address?: string | null;
  price?: number;
  propertyType?: string | null;
  bedrooms?: number;
  bathrooms?: number;
  squareFootage?: number;
  city?: string | null;
  state?: string | null;
  county?: string | null;
  leadSource?: string | null;
  agents?: string | null;
  earnestMoney?: number;
  salePrice?: number;
  commissionRate?: number;
  commissionTotal?: number;
  buySideCommission?: number;
  sellSideCommission?: number;
  companyDollar?: number;
  referralSource?: string | null;
  referralPercentage?: number;
  complianceStatus?: string | null;
  tags?: string | null;
  originalPrice?: number;
  yearBuilt?: number;
  lotSize?: number;
}

/**
 * Create a new upload record. Returns the new upload's uuid.
 */
export async function createUpload(upload: InsertUpload): Promise<string> {
  const supabase = getSupabaseAdmin();

  const { data, error } = await supabase
    .from('uploads')
    .insert({
      tenant_id: upload.tenantId,
      user_id: upload.userId,
      file_name: upload.fileName,
      record_count: upload.recordCount,
      file_size: upload.fileSize ?? null,
      validation_time_ms: upload.validationTimeMs ?? null,
      parsing_time_ms: upload.parsingTimeMs ?? null,
      upload_time_ms: upload.uploadTimeMs ?? null,
      total_time_ms: upload.totalTimeMs ?? null,
      status: upload.status,
    })
    .select('id')
    .single();

  if (error || !data) throw new Error(`Failed to create upload: ${error?.message}`);
  return data.id;
}

/**
 * Get all uploads for a tenant (upload history is shared across a
 * brokerage's users, not siloed per-uploader).
 */
export async function getUserUploads(tenantId: string) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('uploads')
    .select('*')
    .eq('tenant_id', tenantId)
    .order('uploaded_at', { ascending: false });

  if (error) throw new Error(`Failed to fetch uploads: ${error.message}`);
  return data ?? [];
}

/**
 * Get a specific upload by ID, scoped to the tenant.
 */
export async function getUploadById(uploadId: string, tenantId: string) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('uploads')
    .select('*')
    .eq('id', uploadId)
    .maybeSingle();

  if (error) throw new Error(`Failed to fetch upload: ${error.message}`);
  if (!data) return null;
  if (data.tenant_id !== tenantId) throw new Error('Unauthorized');
  return data;
}

/**
 * Bulk insert transaction rows into the live `loops` table, tagged with
 * upload_id so they're grouped as one CSV import. Reuses loops' existing
 * column set rather than a parallel transactions table.
 */
export async function createTransactions(transactionList: InsertTransaction[]) {
  const supabase = getSupabaseAdmin();
  const now = new Date().toISOString();

  const rows = transactionList.map((t) => {
    const agentNames = (t.agents || '').split(',').map((a) => a.trim()).filter(Boolean);
    return {
      tenant_id: t.tenantId,
      upload_id: t.uploadId,
      dotloop_loop_id: t.loopId || null,
      view_url: t.loopViewUrl || null,
      loop_name: t.loopName || null,
      loop_status: t.loopStatus || null,
      created_at_dotloop: t.createdDate || null,
      closing_date: t.closingDate || null,
      listing_date: t.listingDate || null,
      offer_date: t.offerDate || null,
      address: t.address || null,
      listing_price: t.price || 0,
      property_type: t.propertyType || null,
      bedrooms: t.bedrooms ? String(t.bedrooms) : null,
      bathrooms: t.bathrooms ? String(t.bathrooms) : null,
      square_footage: t.squareFootage ? String(t.squareFootage) : null,
      city: t.city || null,
      state: t.state || null,
      county: t.county || null,
      referral_source: t.referralSource || null,
      listing_agent: agentNames[0] || null,
      buying_agent: agentNames[1] || null,
      earnest_money: t.earnestMoney || 0,
      sale_price: t.salePrice || 0,
      commission_rate: t.commissionRate || 0,
      total_commission: t.commissionTotal || 0,
      commission_buy_side: t.buySideCommission || 0,
      commission_sell_side: t.sellSideCommission || 0,
      referral_pct: t.referralPercentage || 0,
      compliance_status: t.complianceStatus || null,
      tags: t.tags || null,
      original_price: t.originalPrice || 0,
      year_built: t.yearBuilt ? String(t.yearBuilt) : null,
      lot_size: t.lotSize ? String(t.lotSize) : null,
      created_at: now,
      updated_at: now,
    };
  });

  const batchSize = 200;
  for (let i = 0; i < rows.length; i += batchSize) {
    const batch = rows.slice(i, i + batchSize);
    const { error } = await supabase.from('loops').insert(batch);
    if (error) {
      throw new Error(
        `Failed to insert batch starting at row ${i}: ${error.message}. ` +
        `Total records attempted: ${rows.length}`
      );
    }
  }
}

/**
 * Get all transaction (loop) rows for a specific upload.
 */
export async function getTransactionsByUploadId(uploadId: string, tenantId: string) {
  const upload = await getUploadById(uploadId, tenantId);
  if (!upload) throw new Error('Upload not found');

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from('loops').select('*').eq('upload_id', uploadId);
  if (error) throw new Error(`Failed to fetch transactions: ${error.message}`);
  return data ?? [];
}

/**
 * Delete an upload and its loop rows (cascades via upload_id FK).
 */
export async function deleteUpload(uploadId: string, tenantId: string, isAdminAction: boolean = false, adminUser?: any) {
  const upload = await getUploadById(uploadId, tenantId);
  if (!upload) throw new Error('Upload not found');

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('uploads').delete().eq('id', uploadId);
  if (error) throw new Error(`Failed to delete upload: ${error.message}`);

  if (isAdminAction && adminUser) {
    await supabase.from('audit_log').insert({
      tenant_id: tenantId,
      user_id: adminUser.id,
      action: 'upload_deleted',
      resource_type: 'upload',
      resource_id: uploadId,
      details: {
        adminName: adminUser.name || 'Unknown Admin',
        adminEmail: adminUser.email ?? null,
        targetName: upload.file_name,
        raw: JSON.stringify({ uploadedBy: upload.user_id, recordCount: upload.record_count }),
      },
    });
  }
}
