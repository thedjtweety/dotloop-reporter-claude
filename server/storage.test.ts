import 'dotenv/config';
import { describe, expect, it, afterEach } from 'vitest';
import { storagePut, storageGet } from './storage';
import { getSupabaseAdmin } from './lib/supabase';

describe('storage', () => {
  const cleanupKeys: string[] = [];

  afterEach(async () => {
    const supabase = getSupabaseAdmin();
    for (const key of cleanupKeys.splice(0)) {
      const [prefix, ...rest] = key.split('/');
      const bucket = prefix === 'cda-documents' ? 'cda-documents' : 'branding-logos';
      await supabase.storage.from(bucket).remove([rest.join('/')]);
    }
  });

  // Buckets restrict allowed MIME types (application/pdf for cda-documents,
  // image/* for branding-logos), so tests use real content of the right type.
  const onePixelPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );
  const tinyPdf = Buffer.from('%PDF-1.4\n%%EOF');

  it('stores a file in the private cda-documents bucket, accessible only via signed URL', async () => {
    const key = `cda-documents/storage-test-${Date.now()}.pdf`;
    cleanupKeys.push(key);

    const { url } = await storagePut(key, tinyPdf, 'application/pdf');
    expect(url).toContain('/object/sign/cda-documents/');

    const signedRes = await fetch(url);
    expect(signedRes.status).toBe(200);

    const bareUrl = url.split('?')[0].replace('/object/sign/', '/object/');
    const bareRes = await fetch(bareUrl);
    expect(bareRes.status).not.toBe(200);
  });

  it('stores a file in the public branding-logos bucket, readable with no auth', async () => {
    const key = `branding/storage-test-${Date.now()}.png`;
    cleanupKeys.push(key);

    const { url } = await storagePut(key, onePixelPng, 'image/png');
    expect(url).toContain('/object/public/branding-logos/');

    const res = await fetch(url);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
  });

  it('mints a fresh signed URL on every storageGet call for private files', async () => {
    // Signed URL tokens embed an `iat` claim with second-granularity, so two
    // calls in the same clock-second can be byte-identical - space them out
    // to actually exercise "fresh token per call" rather than get a flaky pass.
    const key = `cda-documents/storage-test-fresh-${Date.now()}.pdf`;
    cleanupKeys.push(key);
    await storagePut(key, tinyPdf, 'application/pdf');

    const first = await storageGet(key);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const second = await storageGet(key);
    expect(first.url).not.toBe(second.url);
  });

  it('rejects an unrecognized storage prefix', async () => {
    await expect(storagePut('unknown-prefix/file.txt', 'x')).rejects.toThrow(/Unknown storage prefix/);
  });
});
