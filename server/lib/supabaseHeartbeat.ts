/**
 * Supabase Keepalive Heartbeat
 *
 * Pings the Supabase database on a regular interval to prevent the free-tier
 * project from pausing due to inactivity (Supabase pauses after 1 week idle).
 *
 * Only runs when NODE_ENV !== 'production' OR when SUPABASE_KEEPALIVE=true is
 * set in the environment — production databases on paid plans don't need this,
 * and we don't want unnecessary load on a production instance.
 */
import { getSupabaseAdmin } from './supabase';

const INTERVAL_MS = 4 * 60 * 1000; // every 4 minutes — well under the 7-day threshold

let intervalHandle: ReturnType<typeof setInterval> | null = null;

export function startSupabaseHeartbeat(): void {
  const shouldRun =
    process.env.NODE_ENV !== 'production' ||
    process.env.SUPABASE_KEEPALIVE === 'true';

  if (!shouldRun) {
    console.log('[Heartbeat] Skipping — production environment without SUPABASE_KEEPALIVE=true');
    return;
  }

  if (intervalHandle) {
    console.log('[Heartbeat] Already running — skipping duplicate start');
    return;
  }

  console.log(`[Heartbeat] Starting Supabase keepalive (every ${INTERVAL_MS / 1000}s)`);

  intervalHandle = setInterval(async () => {
    try {
      const supabase = getSupabaseAdmin();
      // Lightweight query — just check that the connection is alive.
      // count: 'exact' with head: true sends no data, just a COUNT(*).
      const { error } = await supabase
        .from('users')
        .select('id', { count: 'exact', head: true });

      if (error) {
        console.warn('[Heartbeat] Ping failed:', error.message);
      } else {
        console.log('[Heartbeat] ✓ Supabase alive', new Date().toISOString());
      }
    } catch (err) {
      console.warn('[Heartbeat] Unexpected error:', err instanceof Error ? err.message : String(err));
    }
  }, INTERVAL_MS);
}

export function stopSupabaseHeartbeat(): void {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
    console.log('[Heartbeat] Stopped');
  }
}
