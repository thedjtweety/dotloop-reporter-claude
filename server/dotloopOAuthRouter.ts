/**
 * Dotloop OAuth Router
 *
 * The actual OAuth handshake (code exchange, token storage) happens
 * server-side in server/routes/dotloop-auth.ts's Express `/callback` route,
 * which is the literal DOTLOOP_REDIRECT_URI Dotloop redirects to — it's not
 * reachable through this tRPC router or the SPA at all. Token refresh and
 * revocation live in lib/dotloop-token-service.ts, called directly by that
 * route and by lib/dotloop-client.ts. This router only covers what the
 * frontend actually drives through tRPC: generating the authorize URL and
 * managing which Dotloop profile a tenant syncs.
 */

import { z } from 'zod';
import { protectedProcedure, publicProcedure, router } from './_core/trpc';
import { tokenEncryption } from './lib/token-encryption';
import { TRPCError } from '@trpc/server';
import { getValidToken } from './lib/dotloop-token-service';
import { DotloopAPIClient } from './lib/dotloop-client';
import { getSupabaseAdmin } from './lib/supabase';

import { DOTLOOP_AUTH_URL } from './config/dotloopOAuth';

/**
 * Get Dotloop OAuth credentials from environment
 */
function getDotloopCredentials() {
  const clientId = process.env.DOTLOOP_CLIENT_ID;
  const clientSecret = process.env.DOTLOOP_CLIENT_SECRET;
  const redirectUri = process.env.DOTLOOP_REDIRECT_URI;

  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error(
      'Dotloop OAuth credentials not configured. ' +
      'Please set DOTLOOP_CLIENT_ID, DOTLOOP_CLIENT_SECRET, and DOTLOOP_REDIRECT_URI'
    );
  }

  return { clientId, clientSecret, redirectUri };
}

export const dotloopOAuthRouter = router({
  /**
   * Get authorization URL for OAuth flow
   * Returns the URL to redirect the user to for authorization
   */
  getAuthorizationUrl: publicProcedure
    .input(z.object({
      state: z.string().optional(),
    }))
    .query(async ({ input }) => {
      try {
        const { clientId, redirectUri } = getDotloopCredentials();

        // Generate CSRF state token if not provided
        const state = input.state || tokenEncryption.hashToken(
          `${Date.now()}-${Math.random()}`
        ).substring(0, 32);

        // ⚠️ DO NOT add a `scope` parameter here.
        // Dotloop's /oauth/authorize endpoint REJECTS any `scope` param with `invalid_scope`.
        // Scopes are assigned at app registration time in the Dotloop developer portal.
        // This was a real bug previously fixed in server/routes/dotloop-auth.ts —
        // see that file's comment block for the full explanation.
        // Valid authorize URL params per Dotloop API docs (https://dotloop.github.io/public-api/):
        //   response_type, client_id, redirect_uri, state, redirect_on_deny
        const params = new URLSearchParams({
          response_type: 'code',
          client_id: clientId,
          redirect_uri: redirectUri,
          state,
          redirect_on_deny: 'true',
        });

        const authUrl = `${DOTLOOP_AUTH_URL}?${params.toString()}`;
        console.log('[dotloopOAuth.getAuthorizationUrl] Generated authorization URL');
        
        return {
          url: authUrl,
          state,
        };
      } catch (error) {
        console.error('[dotloopOAuth.getAuthorizationUrl] Error:', error);
        throw error;
      }
    }),

  listProfiles: protectedProcedure
    .query(async ({ ctx }) => {
      // TODO: getTenantIdFromUser is broken (mysql driver vs postgres URL). Using ctx.user.tenantId directly until tenant-context.ts is fixed.
      const tenantId = ctx.user.tenantId;
      const tenantIdStr = String(tenantId);

      // Get the connection record so we know the currently-selected profile
      const supabase = getSupabaseAdmin();
      const { data: conn, error: connError } = await supabase
        .from('dotloop_connections')
        .select('dotloop_profile_id')
        .eq('tenant_id', tenantIdStr)
        .maybeSingle();

      if (connError || !conn) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'No Dotloop connection found. Please connect your account first.',
        });
      }

      const accessToken = await getValidToken(tenantIdStr);
      const client = new DotloopAPIClient(accessToken);
      const profiles = await client.getProfiles();

      console.log(`[listProfiles] tenant=${tenantIdStr} found ${profiles.length} profiles`);

      return profiles.map((p) => ({
        id: String(p.id ?? ''),
        name: p.name,
        type: p.type,
        isDefault: String(p.id) === String(conn.dotloop_profile_id),
        active: p.active !== false,
      }));
    }),

  /**
   * Switch the active sync profile for this tenant
   */
  setSyncProfile: protectedProcedure
    .input(z.object({ profileId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      // TODO: getTenantIdFromUser is broken (mysql driver vs postgres URL). Using ctx.user.tenantId directly until tenant-context.ts is fixed.
      const tenantId = ctx.user.tenantId;
      const tenantIdStr = String(tenantId);

      const supabase = getSupabaseAdmin();

      // Verify connection exists
      const { data: conn, error: connError } = await supabase
        .from('dotloop_connections')
        .select('dotloop_profile_id')
        .eq('tenant_id', tenantIdStr)
        .maybeSingle();

      if (connError || !conn) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'No Dotloop connection found. Please connect your account first.',
        });
      }

      // Look up profile name
      const accessToken = await getValidToken(tenantIdStr);
      const client = new DotloopAPIClient(accessToken);
      const profiles = await client.getProfiles();
      const matched = profiles.find((p) => String(p.id) === input.profileId);
      const profileName = matched?.name ?? 'Unknown';

      console.log(
        `[setSyncProfile] tenant=${tenantIdStr} switching to profile=${input.profileId} (name=${profileName})`
      );

      // Update the connection record
      await supabase
        .from('dotloop_connections')
        .update({
          dotloop_profile_id: input.profileId,
          dotloop_profile_name: profileName,
        })
        .eq('tenant_id', tenantIdStr);

      // Clear cached loops for this tenant
      const { count } = await supabase
        .from('loops')
        .delete({ count: 'exact' })
        .eq('tenant_id', tenantIdStr);

      console.log(`[setSyncProfile] cleared ${count ?? 0} loops for tenant=${tenantIdStr}`);

      return { profileId: input.profileId, profileName };
    }),
});
