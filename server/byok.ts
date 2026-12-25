import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AiProviderId,
  ByokConnectionStatus,
  ByokCredentialStatus,
  ByokErrorCode,
  ByokStorageMode,
} from '../shared/types.ts';
import {
  decryptSecretAesGcm,
  encryptSecretAesGcm,
  isByokEncryptionConfigured,
  maskApiKey,
  redactSecrets,
  safeLog,
} from './security.ts';

interface StoredCredentialRow {
  user_id: string;
  provider: AiProviderId;
  encrypted_api_key: string;
  iv: string;
  auth_tag: string;
  masked_key: string;
  encryption_algorithm: 'aes-256-gcm';
  key_version: number;
  status: Exclude<ByokConnectionStatus, 'not_configured'>;
  last_tested_at: string | null;
  last_error_code: ByokErrorCode | null;
  last_error_message: string | null;
  updated_at: string;
}

export class ByokError extends Error {
  code: ByokErrorCode;
  statusCode: number;

  constructor(code: ByokErrorCode, message: string, statusCode = 400) {
    super(redactSecrets(message));
    this.name = 'ByokError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface ResolvedGeminiCredential {
  apiKey: string;
  source: 'user_byok' | 'internal_demo';
  ownerUserId: string;
  maskedKey: string;
}

// Isolated process-memory vault for local dev/testing ONLY when Supabase is unset.
// Real customer API keys are NEVER written to .knowlix-data/store.json, cookies, or logs.
const memoryCredentialVault = new Map<string, StoredCredentialRow>();

let cachedSupabaseAdmin: SupabaseClient | null = null;
let cachedSupabaseUrl = '';

// Short-lived cache when public.user_ai_credentials has not been created in Supabase yet (PGRST205).
// Prevents spamming Supabase & error logs on every page load while keeping BYOK fail-closed.
const MISSING_TABLE_CACHE_MS = 60_000;
let supabaseTableMissingUntil = 0;
let supabaseTableMissingLogged = false;

const MISSING_TABLE_MESSAGE =
  'The encrypted credentials table (public.user_ai_credentials) has not been created in Supabase yet. Run migrations/002_byok_credentials.sql in your Supabase SQL Editor, then refresh.';

function isMissingTableError(error: { code?: string | null; message?: string | null }): boolean {
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

function isSupabaseAdminConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SECRET_KEY
  );
}

function getSupabaseAdminClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const serviceKey = process.env.SUPABASE_SECRET_KEY || '';
  if (!url || !serviceKey) {
    throw new ByokError(
      'BYOK_STORAGE_UNAVAILABLE',
      'Supabase server credentials are not configured.',
      503
    );
  }
  if (!cachedSupabaseAdmin || cachedSupabaseUrl !== url) {
    cachedSupabaseAdmin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    cachedSupabaseUrl = url;
  }
  return cachedSupabaseAdmin;
}

export function getByokStorageMode(): ByokStorageMode {
  if (isSupabaseAdminConfigured()) return 'supabase_encrypted';
  if (process.env.NODE_ENV !== 'production') return 'memory_ephemeral';
  return 'unavailable';
}

export function isEncryptionReady(): boolean {
  if (isByokEncryptionConfigured()) return true;
  // Ephemeral in-memory encryption is allowed ONLY in non-production dev/test mode without Supabase.
  return getByokStorageMode() === 'memory_ephemeral' && process.env.NODE_ENV !== 'production';
}

/**
 * Explicitly opt-in internal demo flag.
 * Defaults to false so customer requests NEVER consume the server's GEMINI_API_KEY.
 */
export function isInternalDemoModeEnabled(): boolean {
  return (
    process.env.ENABLE_SERVER_GEMINI_DEMO === 'true' &&
    Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 8)
  );
}

function vaultKey(userId: string, provider: AiProviderId = 'gemini'): string {
  return `${userId}:${provider}`;
}

export function validateGeminiApiKeyFormat(raw: string): string {
  const cleaned = String(raw || '').trim();
  if (!cleaned) {
    throw new ByokError('BYOK_KEY_INVALID', 'Please enter a Google Gemini API key.', 400);
  }
  if (/\s/.test(cleaned)) {
    throw new ByokError(
      'BYOK_KEY_INVALID',
      'The API key must not contain spaces or line breaks.',
      400
    );
  }
  if (cleaned.length < 16 || cleaned.length > 256) {
    throw new ByokError(
      'BYOK_KEY_INVALID',
      'Please enter a valid Google Gemini API key (expected 16–256 characters).',
      400
    );
  }
  return cleaned;
}

function allowEphemeralDevKey(): boolean {
  return getByokStorageMode() === 'memory_ephemeral' && process.env.NODE_ENV !== 'production';
}

function rowToStatus(
  row: StoredCredentialRow | null,
  selectedModel: string
): ByokCredentialStatus {
  const storageMode = getByokStorageMode();
  const encryptionReady = isEncryptionReady();
  const demoModeEnabled = isInternalDemoModeEnabled();

  if (!row) {
    return {
      provider: 'gemini',
      configured: false,
      status: 'not_configured',
      maskedKey: null,
      selectedModel,
      storageMode,
      encryptionReady,
      demoModeEnabled,
      keyVersion: 0,
      lastTestedAt: null,
      lastErrorCode: null,
      lastErrorMessage: null,
      updatedAt: null,
    };
  }

  return {
    provider: row.provider,
    configured: true,
    status: row.status,
    maskedKey: row.masked_key,
    selectedModel,
    storageMode,
    encryptionReady,
    demoModeEnabled,
    keyVersion: row.key_version,
    lastTestedAt: row.last_tested_at,
    lastErrorCode: row.last_error_code,
    lastErrorMessage: row.last_error_message ? redactSecrets(row.last_error_message) : null,
    updatedAt: row.updated_at,
  };
}

async function readRow(
  userId: string,
  provider: AiProviderId = 'gemini',
  options?: { bypassMissingTableCache?: boolean }
): Promise<StoredCredentialRow | null> {
  const mode = getByokStorageMode();
  if (mode === 'unavailable') {
    throw new ByokError(
      'BYOK_STORAGE_UNAVAILABLE',
      'Secure credential storage requires Supabase configuration in production.',
      503
    );
  }
  if (mode === 'supabase_encrypted') {
    if (!options?.bypassMissingTableCache && Date.now() < supabaseTableMissingUntil) {
      throw new ByokError('BYOK_STORAGE_UNAVAILABLE', MISSING_TABLE_MESSAGE, 503);
    }

    const client = getSupabaseAdminClient();
    const { data, error } = await client
      .from('user_ai_credentials')
      .select(
        'user_id,provider,encrypted_api_key,iv,auth_tag,masked_key,encryption_algorithm,key_version,status,last_tested_at,last_error_code,last_error_message,updated_at'
      )
      .eq('user_id', userId)
      .eq('provider', provider)
      .maybeSingle();

    if (error) {
      if (isMissingTableError(error)) {
        supabaseTableMissingUntil = Date.now() + MISSING_TABLE_CACHE_MS;
        if (!supabaseTableMissingLogged) {
          supabaseTableMissingLogged = true;
          safeLog('warn', 'byok_supabase_table_missing', {
            provider,
            code: error.code,
            hint: 'Run migrations/002_byok_credentials.sql in Supabase SQL Editor.',
          });
        }
        throw new ByokError('BYOK_STORAGE_UNAVAILABLE', MISSING_TABLE_MESSAGE, 503);
      }

      safeLog('error', 'byok_read_failed', { userId, provider, code: error.code });
      throw new ByokError(
        'BYOK_STORAGE_UNAVAILABLE',
        'Unable to read encrypted AI credentials from Supabase. Verify migrations/002_byok_credentials.sql has been applied.',
        503
      );
    }

    // Table exists and responded — clear any previous missing-table flag
    supabaseTableMissingUntil = 0;
    supabaseTableMissingLogged = false;
    return (data as StoredCredentialRow | null) || null;
  }

  return memoryCredentialVault.get(vaultKey(userId, provider)) || null;
}

export async function getUserGeminiKeyStatus(
  userId: string,
  selectedModel: string
): Promise<ByokCredentialStatus> {
  const mode = getByokStorageMode();
  if (mode === 'unavailable') {
    return rowToStatus(null, selectedModel);
  }
  try {
    const row = await readRow(userId, 'gemini');
    return rowToStatus(row, selectedModel);
  } catch (err) {
    const status = rowToStatus(null, selectedModel);
    if (err instanceof ByokError) {
      return {
        ...status,
        storageMode: err.code === 'BYOK_STORAGE_UNAVAILABLE' ? 'unavailable' : status.storageMode,
        lastErrorCode: err.code,
        lastErrorMessage: err.message,
      };
    }
    return status;
  }
}

export async function saveUserGeminiKey(
  userId: string,
  rawApiKey: string,
  selectedModel: string
): Promise<ByokCredentialStatus> {
  const mode = getByokStorageMode();
  if (mode === 'unavailable') {
    throw new ByokError(
      'BYOK_STORAGE_UNAVAILABLE',
      'Production BYOK storage requires Supabase and BYOK_ENCRYPTION_KEY. Real keys are never written to local JSON files.',
      503
    );
  }
  if (mode === 'supabase_encrypted' && !isByokEncryptionConfigured()) {
    throw new ByokError(
      'BYOK_ENCRYPTION_KEY_MISSING',
      'BYOK_ENCRYPTION_KEY must be configured (32-byte hex or base64) on the server before saving customer API keys.',
      503
    );
  }

  const cleanKey = validateGeminiApiKeyFormat(rawApiKey);
  const aad = vaultKey(userId, 'gemini');
  let encrypted;
  try {
    encrypted = encryptSecretAesGcm(cleanKey, aad, {
      allowEphemeralDevFallback: allowEphemeralDevKey(),
    });
  } catch (err) {
    throw new ByokError(
      'BYOK_ENCRYPTION_KEY_MISSING',
      err instanceof Error ? err.message : 'Encryption key configuration error.',
      503
    );
  }

  // Always re-probe Supabase when the user explicitly tries to save a key
  // so running migrations/002_byok_credentials.sql takes effect immediately.
  supabaseTableMissingUntil = 0;
  const existing = await readRow(userId, 'gemini', { bypassMissingTableCache: true });
  const nextVersion = existing ? existing.key_version + 1 : 1;
  const now = new Date().toISOString();

  const row: StoredCredentialRow = {
    user_id: userId,
    provider: 'gemini',
    encrypted_api_key: encrypted.ciphertext,
    iv: encrypted.iv,
    auth_tag: encrypted.authTag,
    masked_key: maskApiKey(cleanKey),
    encryption_algorithm: encrypted.algorithm,
    key_version: nextVersion,
    status: 'untested',
    last_tested_at: null,
    last_error_code: null,
    last_error_message: null,
    updated_at: now,
  };

  if (mode === 'supabase_encrypted') {
    const client = getSupabaseAdminClient();
    const { error } = await client
      .from('user_ai_credentials')
      .upsert(row, { onConflict: 'user_id,provider' });
    if (error) {
      if (isMissingTableError(error)) {
        supabaseTableMissingUntil = Date.now() + MISSING_TABLE_CACHE_MS;
        throw new ByokError('BYOK_STORAGE_UNAVAILABLE', MISSING_TABLE_MESSAGE, 503);
      }
      if (error.code === '23503') {
        safeLog('warn', 'byok_fk_mismatch', { userId, provider: 'gemini', code: error.code });
        throw new ByokError(
          'BYOK_STORAGE_UNAVAILABLE',
          'Your signed-in local account ID does not yet exist in Supabase Auth (auth.users). Complete the Supabase Auth migration before persisting keys to Supabase.',
          503
        );
      }
      safeLog('error', 'byok_save_failed', { userId, provider: 'gemini', code: error.code });
      throw new ByokError(
        'BYOK_STORAGE_UNAVAILABLE',
        'Could not save encrypted API key to Supabase. Verify migrations/002_byok_credentials.sql has been applied.',
        503
      );
    }
    supabaseTableMissingUntil = 0;
    supabaseTableMissingLogged = false;
  } else {
    memoryCredentialVault.set(aad, row);
  }

  safeLog('info', existing ? 'byok_key_rotated' : 'byok_key_saved', {
    userId,
    provider: 'gemini',
    keyVersion: nextVersion,
    storageMode: mode,
  });

  return rowToStatus(row, selectedModel);
}

export async function updateUserGeminiKeyStatus(
  userId: string,
  patch: {
    status: Exclude<ByokConnectionStatus, 'not_configured'>;
    lastErrorCode?: ByokErrorCode | null;
    lastErrorMessage?: string | null;
    lastTestedAt?: string;
  },
  selectedModel: string
): Promise<ByokCredentialStatus> {
  const mode = getByokStorageMode();
  const existing = await readRow(userId, 'gemini');
  if (!existing) {
    return rowToStatus(null, selectedModel);
  }
  const now = new Date().toISOString();
  const updated: StoredCredentialRow = {
    ...existing,
    status: patch.status,
    last_tested_at: patch.lastTestedAt ?? now,
    last_error_code: patch.lastErrorCode ?? null,
    last_error_message: patch.lastErrorMessage ? redactSecrets(patch.lastErrorMessage).slice(0, 260) : null,
    updated_at: now,
  };

  if (mode === 'supabase_encrypted') {
    const client = getSupabaseAdminClient();
    const { error } = await client
      .from('user_ai_credentials')
      .update({
        status: updated.status,
        last_tested_at: updated.last_tested_at,
        last_error_code: updated.last_error_code,
        last_error_message: updated.last_error_message,
        updated_at: updated.updated_at,
      })
      .eq('user_id', userId)
      .eq('provider', 'gemini');
    if (error) {
      safeLog('warn', 'byok_status_update_failed', { userId, code: error.code });
    }
  } else {
    memoryCredentialVault.set(vaultKey(userId, 'gemini'), updated);
  }

  return rowToStatus(updated, selectedModel);
}

export async function removeUserGeminiKey(userId: string): Promise<void> {
  const mode = getByokStorageMode();
  if (mode === 'unavailable') {
    throw new ByokError(
      'BYOK_STORAGE_UNAVAILABLE',
      'Secure credential storage is unavailable.',
      503
    );
  }
  if (mode === 'supabase_encrypted') {
    const client = getSupabaseAdminClient();
    const { error } = await client
      .from('user_ai_credentials')
      .delete()
      .eq('user_id', userId)
      .eq('provider', 'gemini');
    if (error) {
      if (isMissingTableError(error)) {
        supabaseTableMissingUntil = Date.now() + MISSING_TABLE_CACHE_MS;
        return;
      }
      safeLog('error', 'byok_delete_failed', { userId, code: error.code });
      throw new ByokError(
        'BYOK_STORAGE_UNAVAILABLE',
        'Could not remove API key from Supabase.',
        503
      );
    }
  } else {
    memoryCredentialVault.delete(vaultKey(userId, 'gemini'));
  }

  safeLog('info', 'byok_key_removed', { userId, provider: 'gemini', storageMode: mode });
}

/**
 * STRICT per-user BYOK credential resolver.
 * Never falls back silently to process.env.GEMINI_API_KEY.
 * Internal demo fallback is ONLY permitted when ENABLE_SERVER_GEMINI_DEMO === 'true'.
 */
export async function resolveGeminiCredentialForUser(
  userId: string | null | undefined,
  options?: { allowInternalDemo?: boolean }
): Promise<ResolvedGeminiCredential> {
  if (userId) {
    const mode = getByokStorageMode();
    if (mode !== 'unavailable') {
      const row = await readRow(userId, 'gemini');
      if (row) {
        if (mode === 'supabase_encrypted' && !isByokEncryptionConfigured()) {
          throw new ByokError(
            'BYOK_ENCRYPTION_KEY_MISSING',
            'Server encryption key (BYOK_ENCRYPTION_KEY) is missing. Cannot decrypt your saved Gemini API key.',
            503
          );
        }
        try {
          const decrypted = decryptSecretAesGcm(
            {
              ciphertext: row.encrypted_api_key,
              iv: row.iv,
              authTag: row.auth_tag,
              algorithm: row.encryption_algorithm,
            },
            vaultKey(userId, 'gemini'),
            { allowEphemeralDevFallback: allowEphemeralDevKey() }
          );
          return {
            apiKey: decrypted,
            source: 'user_byok',
            ownerUserId: userId,
            maskedKey: row.masked_key,
          };
        } catch {
          safeLog('error', 'byok_decrypt_failed', { userId, provider: 'gemini' });
          throw new ByokError(
            'BYOK_ENCRYPTION_KEY_MISSING',
            'Unable to decrypt your saved Gemini API key. Check BYOK_ENCRYPTION_KEY or replace your key in Settings → AI Provider & API Keys.',
            500
          );
        }
      }
    }
  }

  if (options?.allowInternalDemo && isInternalDemoModeEnabled()) {
    const demoKey = process.env.GEMINI_API_KEY!.trim();
    return {
      apiKey: demoKey,
      source: 'internal_demo',
      ownerUserId: userId || 'internal_demo',
      maskedKey: maskApiKey(demoKey),
    };
  }

  throw new ByokError(
    'BYOK_KEY_REQUIRED',
    'No Google Gemini API key is configured for your account. Add your own key under Settings → AI Provider & API Keys to use AI features, or switch to Local Search.',
    428
  );
}

/**
 * Inspect raw encrypted vault metadata for security testing ONLY (never returns plaintext).
 */
export function inspectEncryptedMemoryEntryForTests(userId: string): {
  ciphertext: string;
  iv: string;
  authTag: string;
  maskedKey: string;
  keyVersion: number;
} | null {
  const row = memoryCredentialVault.get(vaultKey(userId, 'gemini'));
  if (!row) return null;
  return {
    ciphertext: row.encrypted_api_key,
    iv: row.iv,
    authTag: row.auth_tag,
    maskedKey: row.masked_key,
    keyVersion: row.key_version,
  };
}

export function clearMemoryVaultForTests(): void {
  memoryCredentialVault.clear();
}
