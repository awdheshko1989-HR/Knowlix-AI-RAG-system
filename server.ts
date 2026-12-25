import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import type {
  CitationItem,
  IntegrationItem,
  LanguageCode,
  OccupationDomain,
  SourceKind,
  SystemCapabilities,
} from './shared/types.ts';
import {
  generateDocxReport,
  generateMarkdownReport,
  generatePdfReport,
  generateThreadPdfReport,
} from './server/exports.ts';
import { SUPPORTED_EXTENSIONS, UNSUPPORTED_FORMAT_NOTICE } from './server/extraction.ts';
import {
  ByokError,
  getByokStorageMode,
  getUserGeminiKeyStatus,
  isEncryptionReady,
  isInternalDemoModeEnabled,
  removeUserGeminiKey,
  resolveGeminiCredentialForUser,
  saveUserGeminiKey,
  updateUserGeminiKeyStatus,
  type ResolvedGeminiCredential,
} from './server/byok.ts';
import {
  DEFAULT_GEMINI_MODEL,
  EMBEDDING_MODEL,
  EMBEDDING_VERSION,
  classifyGeminiError,
  compareDocumentsWithGemini,
  discoverModels,
  embedTextWithStatus,
  formatGeminiError,
  generateGroundedAnswer,
  generateSuggestedQuestions,
  getStaticModelCatalog,
  sanitizeModelChoice,
  summarizeDocumentWithGemini,
  testGeminiConnection,
  type StructuredClaimOutput,
} from './server/gemini.ts';
import { buildLocalDocumentComparison } from './server/compare.ts';
import { retrieveHybridEvidence, verifyQuoteAgainstExcerpt } from './server/retrieval.ts';
import {
  checkRateLimit,
  htmlToReadableText,
  redactSecrets,
  safeLog,
  sanitizeFileName,
  sha256Text,
  signToken,
  validateFileMagicBytes,
  validatePublicHttpUrl,
  verifyPassword,
  verifyToken,
} from './server/security.ts';
import {
  MAX_UPLOAD_BYTES,
  OPERATOR_CONTACT,
  buildUserDataExport,
  createSourceAndQueueJob,
  createUser,
  createWorkspace,
  deleteSourceAndPurge,
  deleteUserAccount,
  deleteWorkspace,
  findUserByEmail,
  findUserById,
  getDb,
  getOrCreateSettings,
  getWorkspaceDashboard,
  getWorkspaceSource,
  inviteWorkspaceMember,
  isSupabaseConfigured,
  listUserWorkspaces,
  listWorkspaceMembers,
  listWorkspaceSources,
  logAuditEvent,
  persistDb,
  publicSource,
  queueReprocessJob,
  readExportBinary,
  readSourceBinary,
  removeWorkspaceMember,
  requireWorkspaceAdmin,
  requireWorkspaceEditor,
  requireWorkspaceMember,
  resolveExactQuoteBBox,
  runPendingJobs,
  seedSampleWorkspaceForUser,
  toPublicUser,
  updateSettings,
  updateUserPassword,
  updateUserProfile,
  updateWorkspace,
  writeExportBinary,
} from './server/store.ts';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const app = express();

app.disable('x-powered-by');
app.use(express.json({ limit: '4mb' }));

// Security headers (do not set X-Frame-Options because preview runs inside an iframe)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

const OCCUPATION_VALUES = [
  'general',
  'manufacturing',
  'engineering',
  'healthcare_admin',
  'education',
  'research',
  'finance',
  'hr',
  'sales',
  'customer_support',
  'construction',
  'operations',
] as const;

const ALLOWED_EXT_TO_KIND: Record<string, SourceKind> = {
  '.pdf': 'pdf',
  '.docx': 'docx',
  '.txt': 'txt',
  '.md': 'md',
  '.markdown': 'md',
  '.csv': 'spreadsheet',
  '.xlsx': 'spreadsheet',
  '.xls': 'spreadsheet',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
  '.mp3': 'audio',
  '.wav': 'audio',
  '.m4a': 'audio',
  '.ogg': 'audio',
  '.mp4': 'video',
  '.webm': 'video',
};

interface AuthRequest extends Request {
  userId?: string;
}

function getClientKey(req: AuthRequest): string {
  return req.userId || req.ip || 'anonymous';
}

function applyRateLimit(bucket: string, maxRequests: number, windowMs: number) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const check = checkRateLimit({ bucket, key: getClientKey(req), maxRequests, windowMs });
    if (!check.allowed) {
      res.setHeader('Retry-After', String(check.retryAfterSec));
      res.status(429).json({
        error: `Too many requests. Please wait ${check.retryAfterSec} seconds and try again.`,
      });
      return;
    }
    next();
  };
}

function getBearerUser(req: Request): string | null {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  const payload = verifyToken<{ sub: string; purpose: string }>(token);
  if (!payload || payload.purpose !== 'session' || !payload.sub) return null;
  const user = findUserById(payload.sub);
  return user ? user.id : null;
}

function requireAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  const uid = getBearerUser(req);
  if (!uid) {
    res.status(401).json({ error: 'Please sign in to access your Knowlix AI workspace.' });
    return;
  }
  req.userId = uid;
  next();
}

function sendError(res: Response, err: unknown, status = 400): void {
  const msg = err instanceof Error ? err.message : 'Something went wrong.';
  const resolvedStatus =
    msg.includes('access denied') || msg.includes('not found')
      ? 404
      : msg.includes('read-only') || msg.includes('Only workspace owners') || msg.includes('Only the workspace owner')
      ? 403
      : status;
  res.status(resolvedStatus).json({ error: msg });
}

// =============================================================================
// Public Capabilities & Integrations Status
// =============================================================================

app.get('/api/capabilities', (_req, res) => {
  const supabaseConfigured = isSupabaseConfigured();
  const demoModeEnabled = isInternalDemoModeEnabled();
  const caps: SystemCapabilities = {
    productName: 'Knowlix AI',
    storageMode: supabaseConfigured ? 'supabase' : 'local',
    supabaseConfigured,
    geminiConfigured: demoModeEnabled,
    byokRequired: true,
    byokEncryptionReady: isEncryptionReady(),
    byokCredentialStorage: getByokStorageMode(),
    demoModeEnabled,
    defaultModel: DEFAULT_GEMINI_MODEL,
    embeddingModel: EMBEDDING_MODEL,
    embeddingVersion: EMBEDDING_VERSION,
    authMode: supabaseConfigured ? 'supabase' : 'local',
    maxUploadBytes: MAX_UPLOAD_BYTES,
    supportedExtensions: SUPPORTED_EXTENSIONS,
    unsupportedNotice: UNSUPPORTED_FORMAT_NOTICE,
    operatorContact: OPERATOR_CONTACT,
  };
  res.json(caps);
});

app.get('/api/integrations', requireAuth, async (req: AuthRequest, res) => {
  const supabaseOk = isSupabaseConfigured();
  const userSettings = getOrCreateSettings(req.userId!);
  const keyStatus = await getUserGeminiKeyStatus(req.userId!, userSettings.selectedModel);
  const integrations: IntegrationItem[] = [
    {
      id: 'gemini-ai',
      name: 'Google Gemini API (BYOK)',
      category: 'ai',
      status: keyStatus.configured && keyStatus.status !== 'invalid_key' && keyStatus.status !== 'expired_key'
        ? 'connected'
        : 'not_configured',
      description: 'Each user brings their own Google Gemini API key for grounded Q&A, embeddings, OCR, transcription, and summaries.',
      detail: keyStatus.configured
        ? `Personal key saved (${keyStatus.maskedKey}, status: ${keyStatus.status}). Model: ${userSettings.selectedModel}. Embeddings: ${EMBEDDING_MODEL} (${EMBEDDING_VERSION}).`
        : 'No personal Gemini API key saved for your account yet. Local Keyword Search remains active.',
      configurationHint: 'Open Account Settings → AI Provider & API Keys to save and test your own Google Gemini API key.',
    },
    {
      id: 'supabase',
      name: 'Supabase (Auth, PostgreSQL, pgvector, Storage)',
      category: 'database',
      status: supabaseOk ? 'connected' : 'not_configured',
      description: 'Encrypted credential vault, Row-Level Security, pgvector semantic search, email verification, and private file buckets.',
      detail: supabaseOk
        ? 'Supabase environment variables are configured. Encrypted BYOK keys use public.user_ai_credentials.'
        : 'Workspace records use .knowlix-data/ and BYOK keys use an ephemeral dev-only memory vault until Supabase variables are added.',
      configurationHint: 'Run SETUP.sql and migrations/002_byok_credentials.sql in Supabase SQL Editor, then configure NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, and BYOK_ENCRYPTION_KEY.',
    },
    {
      id: 'web-import',
      name: 'Authorized Public Web Importer',
      category: 'ingestion',
      status: 'available',
      description: 'Imports public HTTP/HTTPS web pages and XML sitemaps with snapshot versioning and private-network protection.',
      detail: 'No external account required. Login-protected pages and private network addresses are blocked.',
      configurationHint: 'Use the AI Tools → Web Sources page inside any workspace to add and approve public URLs.',
    },
    {
      id: 'report-exports',
      name: 'Document & Thread Report Exporter (PDF / DOCX / MD)',
      category: 'exports',
      status: 'available',
      description: 'Generates downloadable reports and formatted conversation thread PDFs with verified citation tables.',
      detail: 'Short-lived signed download links expire automatically after 15 minutes.',
      configurationHint: 'Click Export PDF inside any chat thread or open AI Tools to draft and export briefs.',
    },
  ];
  res.json({ integrations });
});

// =============================================================================
// Authentication, Profile, Portable Data Export & Account Deletion
// =============================================================================

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8, 'Password must be at least 8 characters.'),
  fullName: z.string().min(2).max(80),
  occupation: z.enum(OCCUPATION_VALUES).optional(),
  organization: z.string().max(120).optional(),
});

app.post('/api/auth/register', applyRateLimit('auth_register', 15, 60_000), async (req, res) => {
  try {
    const parsed = registerSchema.parse(req.body);
    const user = createUser(parsed);
    await seedSampleWorkspaceForUser(user.id);
    const token = signToken({ sub: user.id, purpose: 'session' }, 60 * 60 * 24 * 7);
    res.status(201).json({
      token,
      user: toPublicUser(user),
      settings: getOrCreateSettings(user.id),
      message: 'Account created with a fictional operations sample workspace ready to explore.',
    });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.post('/api/auth/login', applyRateLimit('auth_login', 25, 60_000), async (req, res) => {
  try {
    const schema = z.object({ email: z.string().email(), password: z.string().min(1) });
    const parsed = schema.parse(req.body);
    const user = findUserByEmail(parsed.email);
    if (!user || !verifyPassword(parsed.password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    const token = signToken({ sub: user.id, purpose: 'session' }, 60 * 60 * 24 * 7);
    res.json({
      token,
      user: toPublicUser(user),
      settings: getOrCreateSettings(user.id),
    });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.post('/api/auth/logout', (_req, res) => {
  res.json({ ok: true });
});

app.post('/api/auth/forgot-password', applyRateLimit('auth_reset', 10, 60_000), (req, res) => {
  try {
    const schema = z.object({ email: z.string().email() });
    const { email } = schema.parse(req.body);
    const user = findUserByEmail(email);
    if (user && !isSupabaseConfigured()) {
      const resetToken = signToken({ sub: user.id, purpose: 'reset' }, 60 * 15);
      res.json({
        ok: true,
        localModeResetAvailable: true,
        resetToken,
        message: 'Use the short-lived reset token below to choose a new password. When Supabase Auth is connected, a reset email is sent to your configured Site URL.',
      });
      return;
    }
    res.json({
      ok: true,
      message: 'If that email is registered, password reset instructions have been sent using the configured Supabase Site URL.',
    });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.post('/api/auth/reset-password', applyRateLimit('auth_reset', 10, 60_000), (req, res) => {
  try {
    const schema = z.object({
      token: z.string().min(10),
      newPassword: z.string().min(8),
    });
    const parsed = schema.parse(req.body);
    const payload = verifyToken<{ sub: string; purpose: string }>(parsed.token);
    if (!payload || payload.purpose !== 'reset') {
      res.status(400).json({ error: 'Reset link is invalid or expired.' });
      return;
    }
    updateUserPassword(payload.sub, parsed.newPassword);
    res.json({ ok: true, message: 'Password updated. You can now sign in.' });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
  const user = findUserById(req.userId!);
  if (!user) {
    res.status(401).json({ error: 'Session invalid.' });
    return;
  }
  res.json({ user: toPublicUser(user), settings: getOrCreateSettings(user.id) });
});

app.patch('/api/auth/profile', requireAuth, (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      fullName: z.string().min(2).max(80).optional(),
      occupation: z.enum(OCCUPATION_VALUES).optional(),
      organization: z.string().max(120).optional(),
      preferredLanguage: z.enum(['en', 'hi', 'hinglish']).optional(),
    });
    const user = updateUserProfile(req.userId!, schema.parse(req.body));
    res.json({ user });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.get('/api/auth/export', requireAuth, (req: AuthRequest, res) => {
  try {
    const payload = buildUserDataExport(req.userId!);
    const body = JSON.stringify(payload, null, 2);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename="knowlix-ai-account-export.json"');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.send(body);
  } catch (err) {
    sendError(res, err, 500);
  }
});

app.delete('/api/auth/account', requireAuth, async (req: AuthRequest, res) => {
  try {
    const confirmText = String(req.body?.confirmation || '');
    if (confirmText.trim().toUpperCase() !== 'DELETE') {
      res.status(400).json({ error: 'Type DELETE to confirm permanent account deletion.' });
      return;
    }
    try {
      await removeUserGeminiKey(req.userId!);
    } catch {
      // ensure account deletion completes cleanly even if no key exists
    }
    deleteUserAccount(req.userId!);
    res.json({ ok: true, message: 'Your account, encrypted AI credentials, and owned workspace data have been deleted.' });
  } catch (err) {
    sendError(res, err, 500);
  }
});

// =============================================================================
// Settings, Per-User BYOK AI Provider Credentials & Model Discovery / Testing
// =============================================================================

app.get('/api/settings', requireAuth, (req: AuthRequest, res) => {
  res.json(getOrCreateSettings(req.userId!));
});

app.patch('/api/settings', requireAuth, (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      selectedModel: z.string().optional(),
      preferredLanguage: z.enum(['en', 'hi', 'hinglish']).optional(),
      citationStyle: z.enum(['inline-compact', 'footnote']).optional(),
      theme: z.enum(['light', 'dark', 'system']).optional(),
      locale: z.string().max(20).optional(),
      timezone: z.string().max(60).optional(),
      currency: z.string().max(6).optional(),
      unitSystem: z.enum(['metric', 'imperial']).optional(),
      dateFormat: z.enum(['iso', 'locale']).optional(),
      privacy: z
        .object({
          analyticsEnabled: z.boolean().optional(),
          crashDiagnosticsEnabled: z.boolean().optional(),
          acknowledgedTermsAt: z.string().nullable().optional(),
        })
        .optional(),
    });
    const parsed = schema.parse(req.body);
    const updated = updateSettings(req.userId!, {
      ...parsed,
      selectedModel: parsed.selectedModel ? sanitizeModelChoice(parsed.selectedModel) : undefined,
    });
    res.json(updated);
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.get('/api/settings/ai-provider', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userSettings = getOrCreateSettings(req.userId!);
    const status = await getUserGeminiKeyStatus(req.userId!, userSettings.selectedModel);
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.json({ credential: status, models: getStaticModelCatalog() });
  } catch (err) {
    sendError(res, err, 500);
  }
});

app.put(
  '/api/settings/ai-provider/key',
  requireAuth,
  applyRateLimit('byok_save', 12, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        apiKey: z.string().min(16).max(256),
        selectedModel: z.string().optional(),
        testAfterSave: z.boolean().optional(),
      });
      const parsed = schema.parse(req.body);
      const userSettings = parsed.selectedModel
        ? updateSettings(req.userId!, { selectedModel: sanitizeModelChoice(parsed.selectedModel) })
        : getOrCreateSettings(req.userId!);

      let credentialStatus = await saveUserGeminiKey(
        req.userId!,
        parsed.apiKey,
        userSettings.selectedModel
      );

      logAuditEvent({
        workspaceId: null,
        userId: req.userId!,
        action: credentialStatus.keyVersion > 1 ? 'byok_key_replaced' : 'byok_key_saved',
        resourceType: 'ai_credential',
        resourceId: 'gemini',
        summary: `Saved encrypted Gemini API key (v${credentialStatus.keyVersion}).`,
      });

      let testResult: { ok: boolean; model: string; latencyMs: number; message: string; status: string } | null = null;
      if (parsed.testAfterSave) {
        const resolved = await resolveGeminiCredentialForUser(req.userId!);
        const ping = await testGeminiConnection(resolved, userSettings.selectedModel);
        credentialStatus = await updateUserGeminiKeyStatus(
          req.userId!,
          {
            status: ping.ok ? 'connected' : ping.status === 'not_configured' || ping.status === 'untested' ? 'error' : ping.status,
            lastErrorCode: ping.ok || ping.errorCode === 'UPSTREAM_ERROR' ? null : ping.errorCode || null,
            lastErrorMessage: ping.ok ? null : ping.message,
          },
          userSettings.selectedModel
        );
        testResult = {
          ok: ping.ok,
          model: ping.model,
          latencyMs: ping.latencyMs,
          message: ping.message,
          status: ping.status,
        };
      }

      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.json({ credential: credentialStatus, testResult });
    } catch (err) {
      if (err instanceof ByokError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      sendError(res, err, 400);
    }
  }
);

app.post(
  '/api/settings/ai-provider/test',
  requireAuth,
  applyRateLimit('byok_test', 10, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const userSettings = getOrCreateSettings(req.userId!);
      const requestedModel =
        typeof req.body?.model === 'string'
          ? sanitizeModelChoice(req.body.model)
          : userSettings.selectedModel;

      const resolved = await resolveGeminiCredentialForUser(req.userId!);
      const ping = await testGeminiConnection(resolved, requestedModel);

      const updatedStatus =
        resolved.source === 'user_byok'
          ? await updateUserGeminiKeyStatus(
              req.userId!,
              {
                status: ping.ok
                  ? 'connected'
                  : ping.status === 'not_configured' || ping.status === 'untested'
                  ? 'error'
                  : ping.status,
                lastErrorCode:
                  ping.ok || ping.errorCode === 'UPSTREAM_ERROR' ? null : ping.errorCode || null,
                lastErrorMessage: ping.ok ? null : ping.message,
              },
              userSettings.selectedModel
            )
          : await getUserGeminiKeyStatus(req.userId!, userSettings.selectedModel);

      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.json({ ...ping, credential: updatedStatus });
    } catch (err) {
      if (err instanceof ByokError) {
        res.status(err.statusCode).json({
          ok: false,
          code: err.code,
          status: 'not_configured',
          message: err.message,
          error: err.message,
        });
        return;
      }
      sendError(res, err, 400);
    }
  }
);

app.delete(
  '/api/settings/ai-provider/key',
  requireAuth,
  applyRateLimit('byok_delete', 10, 60_000),
  async (req: AuthRequest, res) => {
    try {
      await removeUserGeminiKey(req.userId!);
      logAuditEvent({
        workspaceId: null,
        userId: req.userId!,
        action: 'byok_key_removed',
        resourceType: 'ai_credential',
        resourceId: 'gemini',
        summary: 'Removed encrypted Gemini API key.',
      });
      const userSettings = getOrCreateSettings(req.userId!);
      const credential = await getUserGeminiKeyStatus(req.userId!, userSettings.selectedModel);
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.json({ ok: true, credential });
    } catch (err) {
      if (err instanceof ByokError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      sendError(res, err, 500);
    }
  }
);

app.get(
  '/api/models/discover',
  requireAuth,
  applyRateLimit('byok_discover', 10, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const credential = await resolveGeminiCredentialForUser(req.userId!);
      const result = await discoverModels(credential);
      res.json(result);
    } catch (err) {
      if (err instanceof ByokError) {
        res.json({
          connected: false,
          models: getStaticModelCatalog(),
          errorCode: err.code,
          note: err.message,
        });
        return;
      }
      sendError(res, err, 400);
    }
  }
);

app.post(
  '/api/models/test',
  requireAuth,
  applyRateLimit('byok_test', 10, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const userSettings = getOrCreateSettings(req.userId!);
      const requested =
        typeof req.body?.model === 'string'
          ? sanitizeModelChoice(req.body.model)
          : userSettings.selectedModel;
      const credential = await resolveGeminiCredentialForUser(req.userId!);
      const ping = await testGeminiConnection(credential, requested);
      if (credential.source === 'user_byok') {
        await updateUserGeminiKeyStatus(
          req.userId!,
          {
            status: ping.ok
              ? 'connected'
              : ping.status === 'not_configured' || ping.status === 'untested'
              ? 'error'
              : ping.status,
            lastErrorCode: ping.ok || ping.errorCode === 'UPSTREAM_ERROR' ? null : ping.errorCode || null,
            lastErrorMessage: ping.ok ? null : ping.message,
          },
          userSettings.selectedModel
        );
      }
      res.json(ping);
    } catch (err) {
      if (err instanceof ByokError) {
        res.status(err.statusCode).json({
          ok: false,
          code: err.code,
          status: 'not_configured',
          message: err.message,
        });
        return;
      }
      sendError(res, err, 400);
    }
  }
);

// =============================================================================
// Multi-Occupation Workspaces, Dashboard & RBAC Member Sharing
// =============================================================================

app.get('/api/workspaces', requireAuth, (req: AuthRequest, res) => {
  res.json({ workspaces: listUserWorkspaces(req.userId!) });
});

app.post('/api/workspaces', requireAuth, (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      name: z.string().min(2).max(160),
      description: z.string().max(1000).optional(),
      workspaceType: z.enum(['personal', 'team', 'organization']).optional(),
      occupation: z.enum(OCCUPATION_VALUES).optional(),
      region: z.string().max(80).optional(),
      department: z.string().max(120).optional(),
      referenceCode: z.string().max(60).optional(),
      retentionDays: z.number().int().min(0).max(3650).optional(),
    });
    const created = createWorkspace(req.userId!, schema.parse(req.body));
    res.status(201).json({ workspace: created });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.patch('/api/workspaces/:workspaceId', requireAuth, (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      name: z.string().min(2).max(160).optional(),
      description: z.string().max(1000).optional(),
      workspaceType: z.enum(['personal', 'team', 'organization']).optional(),
      occupation: z.enum(OCCUPATION_VALUES).optional(),
      region: z.string().max(80).optional(),
      department: z.string().max(120).optional(),
      referenceCode: z.string().max(60).optional(),
      retentionDays: z.number().int().min(0).max(3650).optional(),
    });
    const updated = updateWorkspace(String(req.params.workspaceId), req.userId!, schema.parse(req.body));
    res.json({ workspace: updated });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.post('/api/workspaces/seed-sample', requireAuth, async (req: AuthRequest, res) => {
  try {
    const ws = await seedSampleWorkspaceForUser(req.userId!);
    res.status(201).json({ workspace: ws });
  } catch (err) {
    sendError(res, err, 500);
  }
});

app.delete('/api/workspaces/:workspaceId', requireAuth, (req: AuthRequest, res) => {
  try {
    deleteWorkspace(String(req.params.workspaceId), req.userId!);
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err, 400);
  }
});

app.get('/api/workspaces/:workspaceId/dashboard', requireAuth, (req: AuthRequest, res) => {
  try {
    res.json(getWorkspaceDashboard(String(req.params.workspaceId), req.userId!));
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/workspaces/:workspaceId/members', requireAuth, (req: AuthRequest, res) => {
  try {
    res.json({ members: listWorkspaceMembers(String(req.params.workspaceId), req.userId!) });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/workspaces/:workspaceId/members', requireAuth, (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      email: z.string().email(),
      role: z.enum(['admin', 'editor', 'viewer']),
    });
    const parsed = schema.parse(req.body);
    const member = inviteWorkspaceMember(String(req.params.workspaceId), req.userId!, parsed.email, parsed.role);
    res.status(201).json({ member });
  } catch (err) {
    sendError(res, err);
  }
});

app.delete('/api/workspaces/:workspaceId/members/:targetUserId', requireAuth, (req: AuthRequest, res) => {
  try {
    removeWorkspaceMember(String(req.params.workspaceId), req.userId!, String(req.params.targetUserId));
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/workspaces/:workspaceId/audit-events', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    requireWorkspaceAdmin(workspaceId, req.userId!);
    const events = getDb()
      .auditEvents.filter((e) => e.workspaceId === workspaceId)
      .slice(-40)
      .reverse();
    res.json({ events });
  } catch (err) {
    sendError(res, err);
  }
});

// =============================================================================
// Collections Routes
// =============================================================================

app.get('/api/workspaces/:workspaceId/collections', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    requireWorkspaceMember(workspaceId, req.userId!);
    res.json({ collections: getDb().collections.filter((c) => c.workspaceId === workspaceId) });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/workspaces/:workspaceId/collections', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    requireWorkspaceEditor(workspaceId, req.userId!);
    const schema = z.object({ name: z.string().min(1).max(80), description: z.string().max(300).optional() });
    const parsed = schema.parse(req.body);
    const col = {
      id: crypto.randomUUID(),
      workspaceId,
      name: parsed.name.trim(),
      description: (parsed.description || '').trim(),
      createdAt: new Date().toISOString(),
    };
    getDb().collections.push(col);
    persistDb();
    res.status(201).json({ collection: col });
  } catch (err) {
    sendError(res, err);
  }
});

app.delete('/api/workspaces/:workspaceId/collections/:collectionId', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const collectionId = String(req.params.collectionId);
    requireWorkspaceEditor(workspaceId, req.userId!);
    const db = getDb();
    db.collections = db.collections.filter((c) => !(c.id === collectionId && c.workspaceId === workspaceId));
    for (const s of db.sources) {
      if (s.workspaceId === workspaceId && s.collectionId === collectionId) {
        s.collectionId = null;
      }
    }
    persistDb();
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});

// =============================================================================
// Knowledge Base Sources, Validation, Re-indexing, Expiring Downloads & Deletion
// =============================================================================

app.get('/api/workspaces/:workspaceId/sources', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const sources = listWorkspaceSources(workspaceId, req.userId!);
    const jobs = getDb().jobs.filter((j) => j.workspaceId === workspaceId);
    res.json({ sources, jobs });
  } catch (err) {
    sendError(res, err);
  }
});

app.post(
  '/api/workspaces/:workspaceId/sources/upload',
  requireAuth,
  applyRateLimit('upload', 40, 60_000),
  upload.single('file'),
  (req: AuthRequest, res) => {
    try {
      const workspaceId = String(req.params.workspaceId);
      requireWorkspaceEditor(workspaceId, req.userId!);
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please select a file to upload.' });
        return;
      }
      const ext = path.extname(file.originalname || '').toLowerCase();
      const kind = ALLOWED_EXT_TO_KIND[ext];
      if (!kind) {
        res.status(400).json({
          error: `Unsupported file type "${ext || 'unknown'}". ${UNSUPPORTED_FORMAT_NOTICE}`,
        });
        return;
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        res.status(400).json({ error: 'File exceeds the 25 MB upload limit.' });
        return;
      }
      const magic = validateFileMagicBytes(ext, file.buffer);
      if (!magic.valid) {
        res.status(400).json({ error: magic.reason || 'Uploaded file failed validation.' });
        return;
      }

      const title = String(req.body?.title || file.originalname.replace(/\.[^.]+$/, '')).slice(0, 160);
      const tagsRaw = String(req.body?.tags || '');
      const tags = tagsRaw ? tagsRaw.split(',').map((t) => t.trim()).filter(Boolean) : [];
      const collectionId = req.body?.collectionId ? String(req.body.collectionId) : null;
      const documentDate = req.body?.documentDate ? String(req.body.documentDate) : null;
      const existingSourceId = req.body?.existingSourceId ? String(req.body.existingSourceId) : undefined;
      const changeNote = req.body?.changeNote ? String(req.body.changeNote) : undefined;

      const result = createSourceAndQueueJob({
        userId: req.userId!,
        workspaceId,
        title,
        fileName: sanitizeFileName(file.originalname),
        sourceKind: kind,
        mimeType: file.mimetype || 'application/octet-stream',
        buffer: file.buffer,
        collectionId,
        tags,
        documentDate,
        existingSourceId,
        changeNote,
      });
      res.status(201).json(result);
    } catch (err) {
      sendError(res, err);
    }
  }
);

app.post(
  '/api/workspaces/:workspaceId/sources/text',
  requireAuth,
  applyRateLimit('upload', 40, 60_000),
  (req: AuthRequest, res) => {
    try {
      const workspaceId = String(req.params.workspaceId);
      requireWorkspaceEditor(workspaceId, req.userId!);
      const schema = z.object({
        title: z.string().min(2).max(160),
        text: z.string().min(10).max(250000),
        tags: z.array(z.string()).optional(),
        collectionId: z.string().nullable().optional(),
        documentDate: z.string().nullable().optional(),
      });
      const parsed = schema.parse(req.body);
      const result = createSourceAndQueueJob({
        userId: req.userId!,
        workspaceId,
        title: parsed.title,
        fileName: `${sanitizeFileName(parsed.title)}.txt`,
        sourceKind: 'text',
        mimeType: 'text/plain',
        rawText: parsed.text,
        tags: parsed.tags,
        collectionId: parsed.collectionId || null,
        documentDate: parsed.documentDate || null,
      });
      res.status(201).json(result);
    } catch (err) {
      sendError(res, err);
    }
  }
);

app.patch('/api/workspaces/:workspaceId/sources/:sourceId', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const sourceId = String(req.params.sourceId);
    requireWorkspaceEditor(workspaceId, req.userId!);
    const s = getWorkspaceSource(workspaceId, sourceId, req.userId!);
    const schema = z.object({
      isSelected: z.boolean().optional(),
      title: z.string().min(1).max(160).optional(),
      tags: z.array(z.string()).optional(),
      collectionId: z.string().nullable().optional(),
      documentDate: z.string().nullable().optional(),
      approvalStatus: z.enum(['verified', 'draft', 'unverified']).optional(),
    });
    const patch = schema.parse(req.body);
    if (typeof patch.isSelected === 'boolean') s.isSelected = patch.isSelected;
    if (patch.title) s.title = patch.title.trim();
    if (patch.tags) s.tags = patch.tags.map((t) => t.trim()).filter(Boolean);
    if (patch.collectionId !== undefined) s.collectionId = patch.collectionId;
    if (patch.documentDate !== undefined) s.documentDate = patch.documentDate;
    if (patch.approvalStatus) s.approvalStatus = patch.approvalStatus;
    s.updatedAt = new Date().toISOString();
    persistDb();
    res.json({ source: publicSource(s) });
  } catch (err) {
    sendError(res, err);
  }
});

app.delete('/api/workspaces/:workspaceId/sources/:sourceId', requireAuth, (req: AuthRequest, res) => {
  try {
    deleteSourceAndPurge(String(req.params.workspaceId), String(req.params.sourceId), req.userId!);
    res.json({ ok: true, message: 'Source disabled and all derived chunks/embeddings purged.' });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/workspaces/:workspaceId/sources/:sourceId/reprocess', requireAuth, (req: AuthRequest, res) => {
  try {
    const job = queueReprocessJob(String(req.params.workspaceId), String(req.params.sourceId), req.userId!, 'reprocess');
    res.json({ job });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/workspaces/:workspaceId/sources/:sourceId/reindex', requireAuth, (req: AuthRequest, res) => {
  try {
    const job = queueReprocessJob(String(req.params.workspaceId), String(req.params.sourceId), req.userId!, 'reindex_embeddings');
    res.json({ job });
  } catch (err) {
    sendError(res, err);
  }
});

app.post(
  '/api/workspaces/:workspaceId/sources/reindex-all',
  requireAuth,
  applyRateLimit('reindex_all', 6, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const workspaceId = String(req.params.workspaceId);
      requireWorkspaceEditor(workspaceId, req.userId!);
      // Verify the calling user has their own BYOK key before queuing bulk reindexing
      await resolveGeminiCredentialForUser(req.userId!);

      const sources = listWorkspaceSources(workspaceId, req.userId!).filter(
        (s) => s.status === 'ready' && s.chunkCount > 0 && s.embeddedChunkCount < s.chunkCount
      );
      if (sources.length === 0) {
        res.json({ queued: 0, message: 'All ready sources already have semantic vectors.' });
        return;
      }

      const jobs = sources.map((s) =>
        queueReprocessJob(workspaceId, s.id, req.userId!, 'reindex_embeddings')
      );
      logAuditEvent({
        workspaceId,
        userId: req.userId!,
        action: 'workspace_reindex_queued',
        resourceType: 'workspace',
        resourceId: workspaceId,
        summary: `Queued semantic vector generation for ${jobs.length} source(s).`,
      });
      // Start processing queued reindex jobs immediately without blocking the 202 response
      setImmediate(() => {
        void runPendingJobs(Math.min(jobs.length + 1, 10)).catch(() => {});
      });

      res.status(202).json({
        queued: jobs.length,
        jobs,
        message: `Queued semantic vector generation for ${jobs.length} source${jobs.length === 1 ? '' : 's'} using your Gemini API key.`,
      });
    } catch (err) {
      if (err instanceof ByokError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      sendError(res, err);
    }
  }
);

app.post(
  '/api/workspaces/:workspaceId/sources/compare',
  requireAuth,
  applyRateLimit('compare_sources', 15, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const workspaceId = String(req.params.workspaceId);
      const parsed = z
        .object({
          sourceIdA: z.string().min(1),
          sourceIdB: z.string().min(1),
          mode: z.enum(['local', 'gemini']).default('local'),
          language: z.enum(['en', 'hi', 'hinglish']).optional(),
        })
        .parse(req.body);

      if (parsed.sourceIdA === parsed.sourceIdB) {
        res.status(400).json({ error: 'Choose two different sources to compare.' });
        return;
      }

      const sourceA = getWorkspaceSource(workspaceId, parsed.sourceIdA, req.userId!);
      const sourceB = getWorkspaceSource(workspaceId, parsed.sourceIdB, req.userId!);
      const db = getDb();

      const pagesA = db.pages
        .filter((p) => p.sourceId === sourceA.id && p.versionNumber === sourceA.currentVersion)
        .sort((a, b) => a.pageNumber - b.pageNumber);
      const pagesB = db.pages
        .filter((p) => p.sourceId === sourceB.id && p.versionNumber === sourceB.currentVersion)
        .sort((a, b) => a.pageNumber - b.pageNumber);

      if (pagesA.length === 0 || pagesB.length === 0) {
        res.status(400).json({
          error: 'Both selected sources need extracted text before they can be compared.',
        });
        return;
      }

      const result = buildLocalDocumentComparison(
        {
          id: sourceA.id,
          title: sourceA.title,
          versionNumber: sourceA.currentVersion,
          docCategory: sourceA.docCategory,
          pageCount: sourceA.pageCount || pagesA.length,
          pages: pagesA.map((p) => ({ pageNumber: p.pageNumber, cleanedText: p.cleanedText })),
        },
        {
          id: sourceB.id,
          title: sourceB.title,
          versionNumber: sourceB.currentVersion,
          docCategory: sourceB.docCategory,
          pageCount: sourceB.pageCount || pagesB.length,
          pages: pagesB.map((p) => ({ pageNumber: p.pageNumber, cleanedText: p.cleanedText })),
        }
      );

      if (parsed.mode === 'gemini') {
        const userSettings = getOrCreateSettings(req.userId!);
        const credential = await resolveGeminiCredentialForUser(req.userId!);
        const lang = (parsed.language || userSettings.preferredLanguage || 'en') as LanguageCode;
        const textA = pagesA.map((p) => p.cleanedText).join('\n\n');
        const textB = pagesB.map((p) => p.cleanedText).join('\n\n');
        const aiAnalysis = await compareDocumentsWithGemini(credential, {
          titleA: sourceA.title,
          textA,
          titleB: sourceB.title,
          textB,
          language: lang,
          model: userSettings.selectedModel,
        });
        result.mode = 'gemini_semantic';
        result.modelUsed = userSettings.selectedModel;
        result.aiAnalysis = aiAnalysis;
        result.note = `Semantic comparison generated with your Gemini API key (${userSettings.selectedModel}). Draft for human review.`;
      } else {
        result.note =
          'Local side-by-side clause and numeric-delta comparison (no AI model called). Switch to AI Semantic Compare to analyze meaning with your Gemini key.';
      }

      res.json({ comparison: result });
    } catch (err) {
      if (err instanceof ByokError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      if (err instanceof z.ZodError) {
        res.status(400).json({ error: 'Invalid comparison request.' });
        return;
      }
      const classified = classifyGeminiError(err);
      if (classified.code.startsWith('BYOK_') || classified.code === 'UPSTREAM_ERROR') {
        res.status(classified.httpStatus).json({ error: classified.message, code: classified.code });
        return;
      }
      sendError(res, err);
    }
  }
);

app.get('/api/workspaces/:workspaceId/sources/:sourceId/pages', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const sourceId = String(req.params.sourceId);
    const source = getWorkspaceSource(workspaceId, sourceId, req.userId!);
    const pages = getDb()
      .pages.filter((p) => p.sourceId === source.id && p.versionNumber === source.currentVersion)
      .sort((a, b) => a.pageNumber - b.pageNumber);
    res.json({ source: publicSource(source), pages });
  } catch (err) {
    sendError(res, err);
  }
});

app.post(
  '/api/workspaces/:workspaceId/sources/:sourceId/summarize',
  requireAuth,
  applyRateLimit('summarize', 15, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const workspaceId = String(req.params.workspaceId);
      const sourceId = String(req.params.sourceId);
      const source = getWorkspaceSource(workspaceId, sourceId, req.userId!);
      const userSettings = getOrCreateSettings(req.userId!);
      const credential = await resolveGeminiCredentialForUser(req.userId!);
      const text = getDb()
        .pages.filter((p) => p.sourceId === source.id && p.versionNumber === source.currentVersion)
        .sort((a, b) => a.pageNumber - b.pageNumber)
        .map((p) => p.cleanedText)
        .join('\n\n');
      if (!text.trim()) {
        res.status(400).json({ error: 'This source has no extracted text to summarize yet.' });
        return;
      }
      const language = (req.body?.language as LanguageCode) || userSettings.preferredLanguage || 'en';
      const summary = await summarizeDocumentWithGemini(credential, {
        title: source.title,
        text,
        language,
        model: userSettings.selectedModel,
      });
      res.json({ summary, modelUsed: userSettings.selectedModel });
    } catch (err) {
      if (err instanceof ByokError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      const classified = classifyGeminiError(err);
      res.status(classified.httpStatus).json({ error: classified.message, code: classified.code });
    }
  }
);

app.patch('/api/workspaces/:workspaceId/sources/:sourceId/pages/:pageNumber', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const sourceId = String(req.params.sourceId);
    const pageNumber = Number(req.params.pageNumber);
    requireWorkspaceEditor(workspaceId, req.userId!);
    const source = getWorkspaceSource(workspaceId, sourceId, req.userId!);
    const schema = z.object({ cleanedText: z.string().min(1).max(100000) });
    const { cleanedText } = schema.parse(req.body);

    const page = getDb().pages.find(
      (p) => p.sourceId === source.id && p.versionNumber === source.currentVersion && p.pageNumber === pageNumber
    );
    if (!page) {
      res.status(404).json({ error: 'Page not found.' });
      return;
    }
    page.cleanedText = cleanedText;
    page.userCorrected = true;
    page.lowConfidence = false;
    page.uncertainSpans = [];
    persistDb();
    const job = queueReprocessJob(workspaceId, sourceId, req.userId!);
    res.json({ page, job });
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/workspaces/:workspaceId/sources/:sourceId/download-link', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const sourceId = String(req.params.sourceId);
    const source = getWorkspaceSource(workspaceId, sourceId, req.userId!);
    if (!source.storageRelPath) {
      res.status(404).json({ error: 'This source has no binary original file attached.' });
      return;
    }
    const token = signToken(
      { purpose: 'file_download', sub: req.userId!, workspaceId, sourceId: source.id, kind: 'source' },
      60 * 10
    );
    res.json({ url: `/api/files/${token}`, expiresInSeconds: 600, fileName: source.fileName, mimeType: source.mimeType });
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/files/:token', (req, res) => {
  const payload = verifyToken<{
    purpose: string;
    sub: string;
    workspaceId: string;
    sourceId?: string;
    reportId?: string;
    kind: 'source' | 'report';
  }>(String(req.params.token));

  if (!payload || payload.purpose !== 'file_download') {
    res.status(403).json({ error: 'This private file link has expired or is invalid.' });
    return;
  }

  try {
    requireWorkspaceMember(payload.workspaceId, payload.sub);
    if (payload.kind === 'source' && payload.sourceId) {
      const source = getWorkspaceSource(payload.workspaceId, payload.sourceId, payload.sub);
      const buf = readSourceBinary(source.storageRelPath);
      if (!buf) {
        res.status(404).json({ error: 'File no longer available.' });
        return;
      }
      res.setHeader('Content-Type', source.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `inline; filename="${sanitizeFileName(source.fileName)}"`);
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.send(buf);
      return;
    }
    if (payload.kind === 'report' && payload.reportId) {
      const report = getDb().reports.find(
        (r) => r.id === payload.reportId && r.workspaceId === payload.workspaceId && r.userId === payload.sub
      );
      if (!report) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }
      const buf = readExportBinary(report.storageRelPath);
      if (!buf) {
        res.status(404).json({ error: 'Report file not found.' });
        return;
      }
      const mime =
        report.format === 'pdf'
          ? 'application/pdf'
          : report.format === 'md'
          ? 'text/markdown; charset=utf-8'
          : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      res.setHeader('Content-Type', mime);
      res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFileName(report.fileName)}"`);
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.send(buf);
      return;
    }
    res.status(400).json({ error: 'Invalid file request.' });
  } catch (err) {
    sendError(res, err, 403);
  }
});

app.post('/api/jobs/run', requireAuth, async (_req, res) => {
  const count = await runPendingJobs(5);
  res.json({ processed: count });
});

// =============================================================================
// Authorized Public Website Sources & Sitemap Snapshots
// =============================================================================

app.get('/api/workspaces/:workspaceId/websites', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    requireWorkspaceMember(workspaceId, req.userId!);
    res.json({ websites: getDb().websites.filter((w) => w.workspaceId === workspaceId) });
  } catch (err) {
    sendError(res, err);
  }
});

app.post(
  '/api/workspaces/:workspaceId/websites',
  requireAuth,
  applyRateLimit('web_import', 15, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const workspaceId = String(req.params.workspaceId);
      requireWorkspaceEditor(workspaceId, req.userId!);
      const schema = z.object({
        url: z.string().url(),
        title: z.string().max(160).optional(),
        isSitemap: z.boolean().optional(),
        refreshIntervalHours: z.number().int().min(1).max(720).optional(),
      });
      const parsed = schema.parse(req.body);
      const safeUrl = await validatePublicHttpUrl(parsed.url);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      let html = '';
      try {
        const response = await fetch(safeUrl.toString(), {
          signal: controller.signal,
          redirect: 'manual',
          headers: { 'User-Agent': 'KnowlixAI-KnowledgeAssistant/1.0' },
        });
        if (!response.ok) {
          throw new Error(`Website returned HTTP ${response.status}. Confirm the page is publicly accessible without login.`);
        }
        html = (await response.text()).slice(0, 600000);
      } finally {
        clearTimeout(timer);
      }

      const extracted = parsed.isSitemap
        ? {
            title: parsed.title || `Sitemap: ${safeUrl.hostname}`,
            text: Array.from(html.matchAll(/<loc>([^<]+)<\/loc>/gi))
              .map((m) => m[1].trim())
              .slice(0, 60)
              .join('\n'),
          }
        : htmlToReadableText(html);

      if (!extracted.text || extracted.text.length < 20) {
        throw new Error('Could not extract readable public text from that URL. It may require sign-in or dynamic rendering.');
      }

      const websiteId = crypto.randomUUID();
      const now = new Date().toISOString();
      const website = {
        id: websiteId,
        workspaceId,
        sourceId: null as string | null,
        url: safeUrl.toString(),
        isSitemap: Boolean(parsed.isSitemap),
        title: parsed.title?.trim() || extracted.title || safeUrl.hostname,
        refreshIntervalHours: parsed.refreshIntervalHours || 168,
        approved: false,
        lastFetchedAt: now,
        lastStatus: 'fetched — awaiting approval',
        createdAt: now,
        snapshots: [
          {
            id: crypto.randomUUID(),
            websiteSourceId: websiteId,
            snapshotNumber: 1,
            contentHash: sha256Text(extracted.text),
            cleanedText: extracted.text.slice(0, 40000),
            diffSummary: 'Initial snapshot imported.',
            approved: false,
            fetchedAt: now,
          },
        ],
      };
      getDb().websites.push(website);
      logAuditEvent({
        workspaceId,
        userId: req.userId!,
        action: 'website_imported',
        resourceType: 'website',
        resourceId: websiteId,
        summary: 'Imported public web snapshot awaiting approval.',
      });
      persistDb();
      res.status(201).json({ website });
    } catch (err) {
      sendError(res, err, 400);
    }
  }
);

app.post(
  '/api/workspaces/:workspaceId/websites/:websiteId/refresh',
  requireAuth,
  applyRateLimit('web_import', 15, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const workspaceId = String(req.params.workspaceId);
      const websiteId = String(req.params.websiteId);
      requireWorkspaceEditor(workspaceId, req.userId!);
      const w = getDb().websites.find((item) => item.id === websiteId && item.workspaceId === workspaceId);
      if (!w) {
        res.status(404).json({ error: 'Website source not found.' });
        return;
      }
      const safeUrl = await validatePublicHttpUrl(w.url);
      const response = await fetch(safeUrl.toString(), {
        redirect: 'manual',
        headers: { 'User-Agent': 'KnowlixAI-KnowledgeAssistant/1.0' },
      });
      if (!response.ok) {
        throw new Error(`Refresh returned HTTP ${response.status}.`);
      }
      const html = (await response.text()).slice(0, 600000);
      const extracted = htmlToReadableText(html);
      const newHash = sha256Text(extracted.text);
      const latest = w.snapshots[w.snapshots.length - 1];
      const changed = !latest || latest.contentHash !== newHash;
      const now = new Date().toISOString();
      if (changed) {
        const lenDelta = extracted.text.length - (latest?.cleanedText.length || 0);
        w.snapshots.push({
          id: crypto.randomUUID(),
          websiteSourceId: w.id,
          snapshotNumber: w.snapshots.length + 1,
          contentHash: newHash,
          cleanedText: extracted.text.slice(0, 40000),
          diffSummary: `Content updated (${lenDelta >= 0 ? '+' : ''}${lenDelta} characters vs. snapshot v${latest?.snapshotNumber || 0}).`,
          approved: false,
          fetchedAt: now,
        });
        w.lastStatus = 'new snapshot awaiting approval';
      } else {
        w.lastStatus = 'unchanged';
      }
      w.lastFetchedAt = now;
      persistDb();
      res.json({ website: w, changed });
    } catch (err) {
      sendError(res, err);
    }
  }
);

app.post('/api/workspaces/:workspaceId/websites/:websiteId/approve', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const websiteId = String(req.params.websiteId);
    requireWorkspaceEditor(workspaceId, req.userId!);
    const w = getDb().websites.find((item) => item.id === websiteId && item.workspaceId === workspaceId);
    if (!w || w.snapshots.length === 0) {
      res.status(404).json({ error: 'Website source or snapshot not found.' });
      return;
    }
    const latest = w.snapshots[w.snapshots.length - 1];
    latest.approved = true;
    w.approved = true;
    w.lastStatus = `approved (v${latest.snapshotNumber})`;

    const indexed = createSourceAndQueueJob({
      userId: req.userId!,
      workspaceId,
      title: `${w.title} (Web v${latest.snapshotNumber})`,
      fileName: `${sanitizeFileName(w.title)}_v${latest.snapshotNumber}.txt`,
      sourceKind: 'web',
      mimeType: 'text/plain',
      rawText: latest.cleanedText,
      sourceUrl: w.url,
      tags: ['web-snapshot', `v${latest.snapshotNumber}`],
      existingSourceId: w.sourceId || undefined,
      changeNote: latest.diffSummary,
    });
    w.sourceId = indexed.source.id;
    persistDb();
    res.json({ website: w, source: indexed.source });
  } catch (err) {
    sendError(res, err);
  }
});

app.delete('/api/workspaces/:workspaceId/websites/:websiteId', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const websiteId = String(req.params.websiteId);
    requireWorkspaceEditor(workspaceId, req.userId!);
    const db = getDb();
    const w = db.websites.find((item) => item.id === websiteId && item.workspaceId === workspaceId);
    if (!w) {
      res.status(404).json({ error: 'Website source not found.' });
      return;
    }
    if (w.sourceId) {
      try {
        deleteSourceAndPurge(workspaceId, w.sourceId, req.userId!);
      } catch {
        // already purged
      }
    }
    db.websites = db.websites.filter((item) => item.id !== websiteId);
    persistDb();
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});

// =============================================================================
// Chat Threads, Hybrid RAG Retrieval & Strict Citation Verification
// =============================================================================

app.get('/api/workspaces/:workspaceId/threads', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    requireWorkspaceMember(workspaceId, req.userId!);
    const search = String(req.query.q || '').trim().toLowerCase();
    const db = getDb();
    const threads = db.threads
      .filter((t) => t.workspaceId === workspaceId && t.userId === req.userId!)
      .map((t) => {
        const msgs = db.messages.filter((m) => m.threadId === t.id);
        return { ...t, messageCount: msgs.length, _searchText: `${t.title} ${msgs.map((m) => m.content).join(' ')}`.toLowerCase() };
      })
      .filter((t) => !search || t._searchText.includes(search))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(({ _searchText: _ignored, ...rest }) => rest);
    res.json({ threads });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/workspaces/:workspaceId/threads', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    requireWorkspaceMember(workspaceId, req.userId!);
    const readyIds = listWorkspaceSources(workspaceId, req.userId!)
      .filter((s) => s.status === 'ready' && s.isSelected)
      .map((s) => s.id);
    const now = new Date().toISOString();
    const scopeMode = req.body?.scopeMode === 'whole_workspace' ? 'whole_workspace' : 'selected_sources';
    const thread = {
      id: crypto.randomUUID(),
      workspaceId,
      userId: req.userId!,
      title: String(req.body?.title || 'New Chat').slice(0, 120),
      selectedSourceIds: Array.isArray(req.body?.selectedSourceIds) ? req.body.selectedSourceIds : readyIds,
      scopeMode: scopeMode as 'whole_workspace' | 'selected_sources',
      createdAt: now,
      updatedAt: now,
    };
    getDb().threads.push(thread);
    persistDb();
    res.status(201).json({ thread });
  } catch (err) {
    sendError(res, err);
  }
});

app.delete('/api/workspaces/:workspaceId/threads/:threadId', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const threadId = String(req.params.threadId);
    requireWorkspaceMember(workspaceId, req.userId!);
    const db = getDb();
    const t = db.threads.find((item) => item.id === threadId && item.workspaceId === workspaceId && item.userId === req.userId!);
    if (!t) {
      res.status(404).json({ error: 'Chat thread not found.' });
      return;
    }
    db.messages = db.messages.filter((m) => m.threadId !== threadId);
    db.threads = db.threads.filter((item) => item.id !== threadId);
    persistDb();
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/workspaces/:workspaceId/threads/:threadId/messages', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const threadId = String(req.params.threadId);
    requireWorkspaceMember(workspaceId, req.userId!);
    const db = getDb();
    const t = db.threads.find((item) => item.id === threadId && item.workspaceId === workspaceId && item.userId === req.userId!);
    if (!t) {
      res.status(404).json({ error: 'Chat thread not found.' });
      return;
    }
    const messages = db.messages
      .filter((m) => m.threadId === threadId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    res.json({ thread: t, messages });
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/workspaces/:workspaceId/suggestions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const ws = requireWorkspaceMember(workspaceId, req.userId!);
    const sources = listWorkspaceSources(workspaceId, req.userId!).filter((s) => s.status === 'ready' && s.isSelected);
    const userSettings = getOrCreateSettings(req.userId!);
    const lang = (String(req.query.language || userSettings.preferredLanguage) as LanguageCode) || 'en';

    const fallback: string[] = [];
    if (sources.some((s) => s.tags.includes('contradiction') || s.approvalStatus === 'draft')) {
      fallback.push('Compare draft procedures against approved updates and highlight every contradiction.');
    }
    if (sources.some((s) => s.hasUncertainFields || s.sourceKind === 'scanned_pdf')) {
      fallback.push('Which scanned values or readings are flagged as unclear and need human verification?');
    }
    if (sources.some((s) => s.sourceKind === 'spreadsheet')) {
      fallback.push('Summarize key anomalies or out-of-band readings across the spreadsheet and logs.');
    }
    if (sources.length > 0) {
      fallback.push('Give me an executive summary, open gaps, and action items in a structured table.');
    }

    let aiSuggestions: string[] = [];
    try {
      const credential = await resolveGeminiCredentialForUser(req.userId!);
      aiSuggestions = await generateSuggestedQuestions(
        credential,
        ws.name,
        ws.occupation,
        sources.map((s) => `${s.title} (${s.docCategory}, status=${s.approvalStatus}, tags=${s.tags.join(',')})`),
        lang,
        userSettings.selectedModel
      );
    } catch {
      // No BYOK key configured yet — gracefully show deterministic workspace prompts without touching any server key.
      aiSuggestions = [];
    }

    res.json({
      questions: (aiSuggestions.length >= 2 ? aiSuggestions : fallback).slice(0, 4),
    });
  } catch (err) {
    sendError(res, err);
  }
});

app.post(
  '/api/workspaces/:workspaceId/threads/:threadId/messages',
  requireAuth,
  applyRateLimit('chat', 30, 60_000),
  async (req: AuthRequest, res) => {
    try {
      const workspaceId = String(req.params.workspaceId);
      const threadId = String(req.params.threadId);
      const ws = requireWorkspaceMember(workspaceId, req.userId!);
      const db = getDb();
      const thread = db.threads.find(
        (t) => t.id === threadId && t.workspaceId === workspaceId && t.userId === req.userId!
      );
      if (!thread) {
        res.status(404).json({ error: 'Chat thread not found.' });
        return;
      }

      const schema = z.object({
        question: z.string().min(1).max(4000),
        mode: z.enum(['gemini', 'local_search']).default('gemini'),
        scopeMode: z.enum(['whole_workspace', 'selected_sources']).optional(),
        language: z.enum(['en', 'hi', 'hinglish']).optional(),
        selectedSourceIds: z.array(z.string()).optional(),
        region: z.string().optional(),
        dateFrom: z.string().optional(),
        dateTo: z.string().optional(),
        replaceMessageId: z.string().optional(),
      });
      const parsed = schema.parse(req.body);
      const userSettings = getOrCreateSettings(req.userId!);
      const lang: LanguageCode = parsed.language || userSettings.preferredLanguage || 'en';
      const scopeMode = parsed.scopeMode || thread.scopeMode || 'selected_sources';
      thread.scopeMode = scopeMode;

      if (parsed.replaceMessageId) {
        const idx = db.messages.findIndex((m) => m.id === parsed.replaceMessageId && m.threadId === threadId);
        if (idx >= 0) {
          const cutoff = db.messages[idx].createdAt;
          db.messages = db.messages.filter((m) => !(m.threadId === threadId && m.createdAt >= cutoff));
        }
      }

      const permittedSources = listWorkspaceSources(workspaceId, req.userId!).filter((s) => s.status === 'ready');
      let validSelectedIds: string[];
      if (scopeMode === 'whole_workspace') {
        validSelectedIds = permittedSources.map((s) => s.id);
      } else {
        const requestedIds =
          parsed.selectedSourceIds && parsed.selectedSourceIds.length > 0
            ? parsed.selectedSourceIds
            : permittedSources.filter((s) => s.isSelected).map((s) => s.id);
        validSelectedIds = requestedIds.filter((id) => permittedSources.some((s) => s.id === id));
      }
      thread.selectedSourceIds = validSelectedIds;

      const history = db.messages
        .filter((m) => m.threadId === threadId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((m) => ({ role: m.role, content: m.content }));

      const userMsg = {
        id: crypto.randomUUID(),
        threadId,
        workspaceId,
        userId: req.userId!,
        role: 'user' as const,
        content: parsed.question.trim(),
        mode: parsed.mode,
        language: lang,
        modelUsed: null,
        citations: [] as CitationItem[],
        verificationNotes: [] as string[],
        suggestedQuestions: [] as string[],
        contraryEvidenceCount: 0,
        weakEvidence: false,
        aiGeneratedLabel: false,
        createdAt: new Date().toISOString(),
      };
      db.messages.push(userMsg);
      if (thread.title === 'New Chat') {
        thread.title = parsed.question.trim().slice(0, 62);
      }
      thread.updatedAt = userMsg.createdAt;
      persistDb();

      // Strictly active-version, authorized chunks in THIS workspace only
      const activeChunks = db.chunks.filter((ch) => {
        const src = permittedSources.find((s) => s.id === ch.sourceId);
        return src && ch.versionNumber === src.currentVersion;
      });

      // Resolve caller's own BYOK credential strictly before calling embeddings or Gemini.
      let userCredential: ResolvedGeminiCredential | null = null;
      if (parsed.mode === 'gemini') {
        try {
          userCredential = await resolveGeminiCredentialForUser(req.userId!);
        } catch (err) {
          const code = err instanceof ByokError ? err.code : 'BYOK_KEY_REQUIRED';
          const status = err instanceof ByokError ? err.statusCode : 428;
          res.status(status).json({
            error:
              err instanceof Error
                ? err.message
                : 'Add your Google Gemini API key under Settings → AI Provider & API Keys to ask AI questions.',
            code,
            userMessage: userMsg,
          });
          return;
        }
      }

      const hasEmbeddedChunks = activeChunks.some(
        (c) => Array.isArray(c.embedding) && c.embedding.length > 0
      );
      const queryEmbedding =
        parsed.mode === 'gemini' && userCredential && hasEmbeddedChunks
          ? (await embedTextWithStatus(userCredential, parsed.question)).vector
          : null;
      const retrieval = retrieveHybridEvidence({
        chunks: activeChunks,
        query: parsed.question,
        queryEmbedding,
        filter: {
          workspaceId,
          selectedSourceIds: validSelectedIds,
          region: parsed.region,
          dateFrom: parsed.dateFrom,
          dateTo: parsed.dateTo,
          topK: 12,
          includeAdjacent: true,
        },
        history,
      });

      // MODE A: Local Keyword Search (explicitly non-AI)
      if (parsed.mode === 'local_search') {
        const hits = retrieval.results.filter((r) => r.keywordScore > 0);
        const citations: CitationItem[] = hits.slice(0, 8).map((r, i) => {
          const boxInfo = resolveExactQuoteBBox(
            r.chunk.sourceId,
            r.chunk.versionNumber,
            r.chunk.pageNumber,
            r.chunk.cleanedExcerpt.slice(0, 120)
          );
          return {
            index: i + 1,
            evidenceId: r.chunk.evidenceId,
            sourceId: r.chunk.sourceId,
            sourceTitle: r.chunk.sourceTitle,
            sourceKind: r.chunk.sourceKind,
            docCategory: r.chunk.docCategory,
            versionNumber: r.chunk.versionNumber,
            pageNumber: r.chunk.pageNumber,
            sectionRef: r.chunk.sectionRef,
            sheetName: r.chunk.sheetName,
            quote: r.chunk.cleanedExcerpt.slice(0, 260),
            claimText: `Keyword match in ${r.chunk.sourceTitle}`,
            verified: true,
            precision:
              r.chunk.sourceKind === 'audio' || r.chunk.sourceKind === 'video'
                ? 'timestamp'
                : r.chunk.sourceKind === 'web'
                ? 'web_snapshot'
                : boxInfo.precision,
            bbox: r.chunk.bbox || boxInfo.bbox,
            startOffset: r.chunk.startOffset,
            endOffset: r.chunk.endOffset,
            mediaStartSec: r.chunk.mediaStartSec,
            mediaEndSec: r.chunk.mediaEndSec,
          };
        });

        const assistantContent =
          hits.length === 0
            ? 'No exact keyword matches were found in the active search scope. Try broadening to **Whole Workspace** or switching to **AI Grounded Answer**.'
            : `**Local Keyword Search Results** (${hits.length} matching passage${hits.length === 1 ? '' : 's'} — no AI model used):\n\n` +
              citations
                .map(
                  (cit) =>
                    `- **${cit.sourceTitle}** (${cit.sheetName ? `Sheet ${cit.sheetName}` : `p. ${cit.pageNumber}`}${cit.sectionRef ? `, ${cit.sectionRef}` : ''}): "${cit.quote.replace(/\n+/g, ' ').slice(0, 200)}" [${cit.index}]`
                )
                .join('\n');

        const assistantMsg = {
          id: crypto.randomUUID(),
          threadId,
          workspaceId,
          userId: req.userId!,
          role: 'assistant' as const,
          content: assistantContent,
          mode: 'local_search' as const,
          language: lang,
          modelUsed: null,
          citations,
          verificationNotes: [`Retrieval: ${retrieval.rankingMethod}`, 'Local keyword search mode — no AI synthesis applied.'],
          suggestedQuestions: [],
          contraryEvidenceCount: retrieval.contraryCount,
          weakEvidence: hits.length === 0,
          aiGeneratedLabel: false,
          createdAt: new Date(Date.now() + 1).toISOString(),
        };
        db.messages.push(assistantMsg);
        thread.updatedAt = assistantMsg.createdAt;
        persistDb();
        res.status(201).json({ userMessage: userMsg, assistantMessage: assistantMsg });
        return;
      }

      // MODE B: Grounded Gemini Answer with strict per-user BYOK & server-side citation verification
      if (!userCredential) {
        res.status(428).json({
          error:
            'No Google Gemini API key is configured for your account. Open Settings → AI Provider & API Keys to add your key, or switch to Local Search.',
          code: 'BYOK_KEY_REQUIRED',
          userMessage: userMsg,
        });
        return;
      }

      const candidates = retrieval.results.map((r) => ({
        evidenceId: r.chunk.evidenceId,
        sourceTitle: r.chunk.sourceTitle,
        docCategory: r.chunk.docCategory,
        pageNumber: r.chunk.pageNumber,
        sectionRef: r.chunk.sectionRef,
        documentDate: r.chunk.documentDate,
        excerpt: r.chunk.cleanedExcerpt,
        approvalStatus: r.chunk.approvalStatus,
        sourceKind: r.chunk.sourceKind,
      }));

      const chunkMap = new Map(retrieval.results.map((r) => [r.chunk.evidenceId, r.chunk]));

      let output: StructuredClaimOutput;
      try {
        output = await generateGroundedAnswer(userCredential, {
          question: parsed.question,
          language: lang,
          workspaceName: ws.name,
          occupation: ws.occupation,
          region: ws.region,
          conversationHistory: history,
          evidence: candidates,
          model: userSettings.selectedModel,
        });
      } catch (err) {
        const classified = classifyGeminiError(err, userCredential.apiKey);
        if (
          userCredential.source === 'user_byok' &&
          (classified.status === 'invalid_key' ||
            classified.status === 'expired_key' ||
            classified.status === 'quota_exceeded')
        ) {
          await updateUserGeminiKeyStatus(
            req.userId!,
            {
              status: classified.status,
              lastErrorCode: classified.code === 'UPSTREAM_ERROR' ? null : classified.code,
              lastErrorMessage: classified.message,
            },
            userSettings.selectedModel
          );
        }
        res.status(classified.httpStatus).json({
          error: classified.message,
          code: classified.code,
          userMessage: userMsg,
        });
        return;
      }

      const verifyOutput = (out: StructuredClaimOutput) => {
        const verified: CitationItem[] = [];
        const rejectedReasons: string[] = [];

        for (const cl of out.claims) {
          const chunk = chunkMap.get(cl.evidenceId);
          if (!chunk) {
            rejectedReasons.push(`Dropped reference to unknown or unauthorized evidenceId "${cl.evidenceId}".`);
            continue;
          }
          const matchesVerbatim =
            verifyQuoteAgainstExcerpt(cl.quote, chunk.cleanedExcerpt) ||
            verifyQuoteAgainstExcerpt(cl.quote, chunk.rawExcerpt);
          if (!matchesVerbatim) {
            rejectedReasons.push(`Excerpt mismatch in ${chunk.sourceTitle} (p. ${chunk.pageNumber}) — claim dropped pending review.`);
            continue;
          }
          const boxInfo = resolveExactQuoteBBox(chunk.sourceId, chunk.versionNumber, chunk.pageNumber, cl.quote);
          const precision =
            chunk.sourceKind === 'audio' || chunk.sourceKind === 'video'
              ? 'timestamp'
              : chunk.sourceKind === 'web'
              ? 'web_snapshot'
              : boxInfo.precision;

          verified.push({
            index: verified.length + 1,
            evidenceId: chunk.evidenceId,
            sourceId: chunk.sourceId,
            sourceTitle: chunk.sourceTitle,
            sourceKind: chunk.sourceKind,
            docCategory: chunk.docCategory,
            versionNumber: chunk.versionNumber,
            pageNumber: chunk.pageNumber,
            sectionRef: chunk.sectionRef,
            sheetName: chunk.sheetName,
            quote: cl.quote.trim(),
            claimText: cl.claim.trim(),
            verified: true,
            precision,
            bbox: boxInfo.bbox || chunk.bbox,
            startOffset: chunk.startOffset,
            endOffset: chunk.endOffset,
            mediaStartSec: chunk.mediaStartSec,
            mediaEndSec: chunk.mediaEndSec,
            note:
              precision === 'approximate'
                ? 'Scanned/OCR page — exact word box unavailable; check original source.'
                : undefined,
          });
        }
        return { verified, rejectedReasons };
      };

      let check = verifyOutput(output);
      if (check.rejectedReasons.length > 0 && candidates.length > 0) {
        try {
          const retried = await generateGroundedAnswer(userCredential, {
            question: parsed.question,
            language: lang,
            workspaceName: ws.name,
            occupation: ws.occupation,
            region: ws.region,
            conversationHistory: history,
            evidence: candidates,
            model: userSettings.selectedModel,
            retryFeedback: check.rejectedReasons.join('\n'),
          });
          const retryCheck = verifyOutput(retried);
          if (retryCheck.verified.length >= check.verified.length) {
            output = retried;
            check = retryCheck;
          }
        } catch {
          // keep initial verified subset
        }
      }

      const notes: string[] = [
        `Ranking: ${retrieval.rankingMethod}`,
        `Evidence confidence: ${retrieval.confidenceLevel}`,
      ];
      if (!hasEmbeddedChunks) {
        notes.push('Semantic vectors are not yet generated for this workspace — retrieval used BM25 keyword ranking.');
      }
      if (retrieval.weakEvidence) {
        notes.push('Weak or missing direct evidence in the active search scope — verify before relying on this answer.');
      }
      if (retrieval.broadCoverage) {
        notes.push('Broad review mode sampled balanced passages across your selected sources.');
      }
      notes.push(...output.gapsAndUncertainties.map((g) => `Gap / uncertainty: ${g}`));
      notes.push(...check.rejectedReasons);

      const finalBody = [
        output.answer.trim(),
        output.contraryPoints.length > 0
          ? `\n\n**Conflicting or Competing Evidence**\n${output.contraryPoints.map((cp) => `- ${cp}`).join('\n')}`
          : '',
      ]
        .filter(Boolean)
        .join('');

      const assistantMsg = {
        id: crypto.randomUUID(),
        threadId,
        workspaceId,
        userId: req.userId!,
        role: 'assistant' as const,
        content: finalBody || 'No verified answer could be generated from the active workspace sources.',
        mode: 'gemini' as const,
        language: lang,
        modelUsed: userSettings.selectedModel,
        citations: check.verified,
        verificationNotes: notes,
        suggestedQuestions: output.suggestedQuestions,
        contraryEvidenceCount: output.contraryPoints.length,
        weakEvidence: retrieval.weakEvidence,
        aiGeneratedLabel: true,
        createdAt: new Date(Date.now() + 1).toISOString(),
      };

      db.messages.push(assistantMsg);
      thread.updatedAt = assistantMsg.createdAt;
      persistDb();

      res.status(201).json({ userMessage: userMsg, assistantMessage: assistantMsg });
    } catch (err) {
      sendError(res, err, 400);
    }
  }
);

app.delete('/api/workspaces/:workspaceId/threads/:threadId/messages/:messageId', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const threadId = String(req.params.threadId);
    const messageId = String(req.params.messageId);
    requireWorkspaceMember(workspaceId, req.userId!);
    const db = getDb();
    db.messages = db.messages.filter(
      (m) => !(m.id === messageId && m.threadId === threadId && m.workspaceId === workspaceId && m.userId === req.userId!)
    );
    persistDb();
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});

// =============================================================================
// Saved Answers & Saved Prompts (Workspace-level sharing support)
// =============================================================================

app.get('/api/workspaces/:workspaceId/saved-answers', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    requireWorkspaceMember(workspaceId, req.userId!);
    const items = getDb()
      .savedAnswers.filter((sa) => sa.workspaceId === workspaceId && (sa.userId === req.userId! || sa.sharedWithWorkspace))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ savedAnswers: items });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/workspaces/:workspaceId/saved-answers', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    requireWorkspaceMember(workspaceId, req.userId!);
    const schema = z.object({
      title: z.string().min(2).max(160),
      question: z.string().max(2000).optional(),
      answer: z.string().min(1).max(30000),
      messageId: z.string().nullable().optional(),
      citations: z.array(z.any()).optional(),
      notes: z.string().max(2000).optional(),
      sharedWithWorkspace: z.boolean().optional(),
    });
    const parsed = schema.parse(req.body);
    const saved = {
      id: crypto.randomUUID(),
      workspaceId,
      userId: req.userId!,
      messageId: parsed.messageId || null,
      title: parsed.title.trim(),
      question: parsed.question || '',
      answer: parsed.answer,
      citations: (parsed.citations || []) as CitationItem[],
      notes: parsed.notes || '',
      sharedWithWorkspace: Boolean(parsed.sharedWithWorkspace),
      createdAt: new Date().toISOString(),
    };
    getDb().savedAnswers.push(saved);
    persistDb();
    res.status(201).json({ savedAnswer: saved });
  } catch (err) {
    sendError(res, err);
  }
});

app.delete('/api/workspaces/:workspaceId/saved-answers/:id', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    requireWorkspaceMember(workspaceId, req.userId!);
    const db = getDb();
    db.savedAnswers = db.savedAnswers.filter(
      (sa) => !(sa.id === String(req.params.id) && sa.workspaceId === workspaceId && sa.userId === req.userId!)
    );
    persistDb();
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});

app.get('/api/workspaces/:workspaceId/saved-prompts', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    requireWorkspaceMember(workspaceId, req.userId!);
    const prompts = getDb()
      .savedPrompts.filter((p) => p.workspaceId === workspaceId && (p.userId === req.userId! || p.sharedWithWorkspace))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ savedPrompts: prompts });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/workspaces/:workspaceId/saved-prompts', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const ws = requireWorkspaceMember(workspaceId, req.userId!);
    const schema = z.object({
      title: z.string().min(2).max(120),
      prompt: z.string().min(6).max(2000),
      occupation: z.enum(OCCUPATION_VALUES).optional(),
      sharedWithWorkspace: z.boolean().optional(),
    });
    const parsed = schema.parse(req.body);
    const sp = {
      id: crypto.randomUUID(),
      workspaceId,
      userId: req.userId!,
      title: parsed.title.trim(),
      prompt: parsed.prompt.trim(),
      occupation: (parsed.occupation || ws.occupation) as OccupationDomain,
      sharedWithWorkspace: Boolean(parsed.sharedWithWorkspace),
      createdAt: new Date().toISOString(),
    };
    getDb().savedPrompts.push(sp);
    persistDb();
    res.status(201).json({ savedPrompt: sp });
  } catch (err) {
    sendError(res, err);
  }
});

app.delete('/api/workspaces/:workspaceId/saved-prompts/:id', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    requireWorkspaceMember(workspaceId, req.userId!);
    const db = getDb();
    db.savedPrompts = db.savedPrompts.filter(
      (p) => !(p.id === String(req.params.id) && p.workspaceId === workspaceId && p.userId === req.userId!)
    );
    persistDb();
    res.json({ ok: true });
  } catch (err) {
    sendError(res, err);
  }
});

// =============================================================================
// Templates (Occupation-Neutral System + Custom User Templates)
// =============================================================================

app.get('/api/templates', requireAuth, (req: AuthRequest, res) => {
  const templates = getDb().templates.filter((t) => t.isSystem || t.userId === req.userId!);
  res.json({ templates });
});

app.post('/api/templates', requireAuth, (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      title: z.string().min(2).max(100),
      description: z.string().max(260).optional(),
      promptTemplate: z.string().min(10).max(2000),
      category: z.enum(['summary', 'comparison', 'actions', 'risk', 'onboarding', 'report', 'custom']).default('custom'),
      occupations: z.array(z.enum(OCCUPATION_VALUES)).optional(),
    });
    const parsed = schema.parse(req.body);
    const tpl = {
      id: crypto.randomUUID(),
      userId: req.userId!,
      title: parsed.title.trim(),
      description: (parsed.description || '').trim(),
      promptTemplate: parsed.promptTemplate.trim(),
      category: parsed.category,
      occupations: parsed.occupations && parsed.occupations.length > 0 ? parsed.occupations : (['general'] as OccupationDomain[]),
      isSystem: false,
    };
    getDb().templates.push(tpl);
    persistDb();
    res.status(201).json({ template: tpl });
  } catch (err) {
    sendError(res, err);
  }
});

app.delete('/api/templates/:id', requireAuth, (req: AuthRequest, res) => {
  const db = getDb();
  db.templates = db.templates.filter((t) => !(t.id === String(req.params.id) && !t.isSystem && t.userId === req.userId!));
  persistDb();
  res.json({ ok: true });
});

// =============================================================================
// Reports & PDF / DOCX / Markdown Exports
// =============================================================================

app.get('/api/workspaces/:workspaceId/reports', requireAuth, (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    requireWorkspaceMember(workspaceId, req.userId!);
    const reports = getDb()
      .reports.filter((r) => r.workspaceId === workspaceId && r.userId === req.userId!)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => ({
        ...r,
        downloadToken: signToken(
          { purpose: 'file_download', sub: req.userId!, workspaceId, reportId: r.id, kind: 'report' },
          60 * 15
        ),
      }));
    res.json({ reports });
  } catch (err) {
    sendError(res, err);
  }
});

app.post('/api/workspaces/:workspaceId/reports', requireAuth, async (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const ws = requireWorkspaceMember(workspaceId, req.userId!);
    const user = findUserById(req.userId!)!;
    const schema = z.object({
      title: z.string().min(2).max(160),
      reportType: z.string().max(60).default('knowledge_brief'),
      format: z.enum(['pdf', 'docx', 'md']),
      bodyText: z.string().min(5).max(80000),
      citations: z.array(z.any()).optional(),
    });
    const parsed = schema.parse(req.body);
    const citations = (parsed.citations || []) as CitationItem[];

    const payload = {
      title: parsed.title,
      workspaceName: ws.name,
      region: ws.region,
      bodyText: parsed.bodyText,
      citations,
      authorEmail: user.email,
    };

    const buffer =
      parsed.format === 'pdf'
        ? await generatePdfReport(payload)
        : parsed.format === 'md'
        ? generateMarkdownReport(payload)
        : await generateDocxReport(payload);

    const reportId = crypto.randomUUID();
    const fileName = `${sanitizeFileName(parsed.title)}.${parsed.format}`;
    const relPath = writeExportBinary(workspaceId, reportId, fileName, buffer);
    const stored = {
      id: reportId,
      workspaceId,
      userId: req.userId!,
      title: parsed.title.trim(),
      reportType: parsed.reportType,
      format: parsed.format,
      fileName,
      storageRelPath: relPath,
      citationCount: citations.length,
      aiGenerated: true,
      createdAt: new Date().toISOString(),
    };
    getDb().reports.push(stored);
    logAuditEvent({
      workspaceId,
      userId: req.userId!,
      action: 'report_exported',
      resourceType: 'report',
      resourceId: reportId,
      summary: `Exported ${parsed.format.toUpperCase()} report with ${citations.length} citations.`,
    });
    persistDb();

    const downloadToken = signToken(
      { purpose: 'file_download', sub: req.userId!, workspaceId, reportId, kind: 'report' },
      60 * 15
    );
    res.status(201).json({
      report: { ...stored, downloadToken },
      downloadUrl: `/api/files/${downloadToken}`,
    });
  } catch (err) {
    sendError(res, err, 500);
  }
});

app.post('/api/workspaces/:workspaceId/threads/:threadId/export-pdf', requireAuth, async (req: AuthRequest, res) => {
  try {
    const workspaceId = String(req.params.workspaceId);
    const threadId = String(req.params.threadId);
    const ws = requireWorkspaceMember(workspaceId, req.userId!);
    const user = findUserById(req.userId!)!;
    const db = getDb();
    const thread = db.threads.find(
      (t) => t.id === threadId && t.workspaceId === workspaceId && t.userId === req.userId!
    );
    if (!thread) {
      res.status(404).json({ error: 'Chat thread not found.' });
      return;
    }
    const messages = db.messages
      .filter((m) => m.threadId === threadId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (messages.length === 0) {
      res.status(400).json({ error: 'This conversation has no messages to export yet.' });
      return;
    }

    const scopeLabel =
      thread.scopeMode === 'whole_workspace'
        ? 'Whole Workspace'
        : `${thread.selectedSourceIds.length} Selected Source${thread.selectedSourceIds.length === 1 ? '' : 's'}`;

    const { buffer, citationCount } = await generateThreadPdfReport({
      title: thread.title,
      workspaceName: ws.name,
      region: ws.region,
      authorEmail: user.email,
      scopeLabel,
      messages,
    });

    const reportId = crypto.randomUUID();
    const fileName = `${sanitizeFileName(thread.title || 'knowlix-thread')}-report.pdf`;
    const relPath = writeExportBinary(workspaceId, reportId, fileName, buffer);
    const stored = {
      id: reportId,
      workspaceId,
      userId: req.userId!,
      title: `${thread.title} (Thread PDF)`,
      reportType: 'conversation_thread',
      format: 'pdf' as const,
      fileName,
      storageRelPath: relPath,
      citationCount,
      aiGenerated: messages.some((m) => m.aiGeneratedLabel),
      createdAt: new Date().toISOString(),
    };
    db.reports.push(stored);
    logAuditEvent({
      workspaceId,
      userId: req.userId!,
      action: 'thread_pdf_exported',
      resourceType: 'report',
      resourceId: reportId,
      summary: `Exported conversation thread PDF (${messages.length} messages, ${citationCount} citations).`,
    });
    persistDb();

    const downloadToken = signToken(
      { purpose: 'file_download', sub: req.userId!, workspaceId, reportId, kind: 'report' },
      60 * 15
    );
    res.status(201).json({
      report: { ...stored, downloadToken },
      downloadUrl: `/api/files/${downloadToken}`,
    });
  } catch (err) {
    sendError(res, err, 500);
  }
});

// Error handler (always redact accidental secrets from error responses)
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  if (err && 'code' in err && (err as { code?: string }).code === 'LIMIT_FILE_SIZE') {
    res.status(400).json({ error: 'Uploaded file exceeds the 25 MB limit.' });
    return;
  }
  res.status(400).json({ error: redactSecrets(err?.message || 'Unexpected request error.') });
});

// =============================================================================
// Vite Dev Middleware / Production Static Hosting
// =============================================================================

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'API route not found.' });
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    safeLog('info', 'server_started', { port: PORT, product: 'Knowlix AI' });
  });
}

startServer();
