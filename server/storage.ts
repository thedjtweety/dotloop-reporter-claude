// Storage helpers backed by Supabase Storage.
//
// Buckets:
//   cda-documents   — private. CDA PDFs are tenant-sensitive documents;
//                     access is only ever through a freshly-minted signed
//                     URL after a tenant-ownership check in cda-builder.ts,
//                     never a stored/long-lived public URL.
//   branding-logos  — public. Logos are displayed directly via <img src>
//                     across the app; only the server (service role) can
//                     write to it, so uploads still require a tenant check
//                     in the calling procedure even though reads are public.
//
// relKey addressing: callers pass a single "bucket/path" string (unchanged
// from the previous Forge-proxy implementation) and this module maps the
// leading path segment to the actual Supabase bucket.

import { getSupabaseAdmin } from './lib/supabase';

const BUCKET_PREFIXES: Record<string, string> = {
  'cda-documents': 'cda-documents',
  'branding': 'branding-logos',
  'generated': 'branding-logos',
};

const SIGNED_URL_EXPIRY_SECONDS = 60 * 60; // 1 hour

function resolveBucketAndPath(relKey: string): { bucket: string; path: string; isPublic: boolean } {
  const normalized = relKey.replace(/^\/+/, '');
  const [prefix, ...rest] = normalized.split('/');
  const bucket = BUCKET_PREFIXES[prefix];
  if (!bucket) {
    throw new Error(`Unknown storage prefix '${prefix}' in key '${relKey}' — add it to BUCKET_PREFIXES in server/storage.ts`);
  }
  return { bucket, path: rest.join('/') || prefix, isPublic: bucket === 'branding-logos' };
}

async function accessUrl(bucket: string, path: string, isPublic: boolean): Promise<string> {
  const supabase = getSupabaseAdmin();
  if (isPublic) {
    const { data } = supabase.storage.from(bucket).getPublicUrl(path);
    return data.publicUrl;
  }
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, SIGNED_URL_EXPIRY_SECONDS);
  if (error || !data) {
    throw new Error(`Failed to create signed URL: ${error?.message ?? 'unknown error'}`);
  }
  return data.signedUrl;
}

export async function storagePut(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType = "application/octet-stream"
): Promise<{ key: string; url: string }> {
  const { bucket, path, isPublic } = resolveBucketAndPath(relKey);
  const supabase = getSupabaseAdmin();
  const body = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data);

  const { error } = await supabase.storage.from(bucket).upload(path, body, {
    contentType,
    upsert: true,
  });
  if (error) {
    throw new Error(`Storage upload failed (${bucket}/${path}): ${error.message}`);
  }

  const url = await accessUrl(bucket, path, isPublic);
  return { key: relKey, url };
}

export async function storageGet(relKey: string): Promise<{ key: string; url: string; }> {
  const { bucket, path, isPublic } = resolveBucketAndPath(relKey);
  return {
    key: relKey,
    url: await accessUrl(bucket, path, isPublic),
  };
}
