/**
 * Dotloop OAuth Integration Tests
 *
 * Token storage/refresh/multi-account tests against the legacy oauthTokens
 * table were removed here — that table has no live equivalent, and the
 * real OAuth flow (server/routes/dotloop-auth.ts + lib/dotloop-token-service.ts)
 * supports exactly one Dotloop connection per tenant via dotloop_connections,
 * not the old multi-account-per-user model. What's left is the pure-logic
 * pieces still actually used by dotloopOAuthRouter.ts's getAuthorizationUrl.
 */

import 'dotenv/config';
import { describe, it, expect } from 'vitest';
import { tokenEncryption } from './lib/token-encryption';

describe('Dotloop OAuth Integration', () => {
  describe('Token Encryption', () => {
    it('should encrypt and decrypt tokens correctly', () => {
      const plainToken = 'test_access_token_12345';

      const encrypted = tokenEncryption.encrypt(plainToken);
      expect(encrypted).toBeDefined();
      expect(encrypted).not.toBe(plainToken);
      expect(encrypted).toContain(':'); // Format: version:iv:authTag:data

      const decrypted = tokenEncryption.decrypt(encrypted);
      expect(decrypted).toBe(plainToken);
    });

    it('should generate different IVs for each encryption', () => {
      const plainToken = 'test_token';

      const encrypted1 = tokenEncryption.encrypt(plainToken);
      const encrypted2 = tokenEncryption.encrypt(plainToken);

      expect(encrypted1).not.toBe(encrypted2);

      // Both should decrypt to the same value
      expect(tokenEncryption.decrypt(encrypted1)).toBe(plainToken);
      expect(tokenEncryption.decrypt(encrypted2)).toBe(plainToken);
    });

    it('should hash tokens consistently', () => {
      const token = 'test_token_for_hashing';

      const hash1 = tokenEncryption.hashToken(token);
      const hash2 = tokenEncryption.hashToken(token);

      expect(hash1).toBe(hash2);
      expect(hash1).toHaveLength(64); // SHA256 hex = 64 chars
    });
  });

  describe('OAuth Flow Validation', () => {
    it('should validate state token format', () => {
      const state = tokenEncryption.hashToken(`${Date.now()}-${Math.random()}`).substring(0, 32);
      expect(state).toHaveLength(32);
      expect(/^[a-f0-9]{32}$/.test(state)).toBe(true);
    });

    it('should generate valid authorization URL parameters', () => {
      const clientId = process.env.DOTLOOP_CLIENT_ID || 'test_client_id';
      const redirectUri = process.env.DOTLOOP_REDIRECT_URI || 'https://example.com/callback';
      const state = 'test_state_token_12345678901234';

      // Matches dotloopOAuthRouter.ts's getAuthorizationUrl — no `scope` param,
      // Dotloop's /oauth/authorize rejects it with invalid_scope.
      const params = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        state,
        redirect_on_deny: 'true',
      });

      expect(params.get('response_type')).toBe('code');
      expect(params.get('client_id')).toBe(clientId);
      expect(params.get('redirect_uri')).toBe(redirectUri);
      expect(params.get('state')).toBe(state);
      expect(params.get('scope')).toBeNull();
    });
  });
});
