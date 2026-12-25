import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  AuditEventRecord,
  ChatMessage,
  ChatThread,
  CollectionRecord,
  DashboardSummary,
  JobRecord,
  OccupationDomain,
  ReportRecord,
  SavedAnswer,
  SavedPrompt,
  SourceKind,
  SourcePageRecord,
  SourceRecord,
  UserPublic,
  UserSettings,
  WebsiteSource,
  WorkspaceMemberRecord,
  WorkspaceRecord,
  WorkspaceRole,
  WorkspaceTemplate,
  WorkspaceType,
} from '../shared/types.ts';
import {
  buildSemanticChunks,
  classifyDocument,
  detectApprovalStatus,
  extractDocxPages,
  extractPdfPages,
  extractPlainTextPages,
  extractSpreadsheetPages,
  locateQuoteBBox,
  type ExtractedPage,
} from './extraction.ts';
import { createSampleWorkspacePdf } from './exports.ts';
import { ByokError, resolveGeminiCredentialForUser, type ResolvedGeminiCredential } from './byok.ts';
import {
  DEFAULT_GEMINI_MODEL,
  EMBEDDING_DIM,
  EMBEDDING_MODEL,
  EMBEDDING_VERSION,
  embedTextWithStatus,
  extractTextWithVision,
  formatGeminiError,
  transcribeMediaWithGemini,
} from './gemini.ts';
import type { IndexedChunk } from './retrieval.ts';
import {
  hashPassword,
  safeLog,
  safeResolveWithin,
  sanitizeFileName,
  sha256Buffer,
  sha256Text,
} from './security.ts';

interface StoredUser extends UserPublic {
  passwordHash: string;
}

interface StoredWorkspace extends Omit<WorkspaceRecord, 'memberRole' | 'sourceCount' | 'memberCount'> {}

interface WorkspaceMember {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  addedAt: string;
}

interface StoredSource extends SourceRecord {
  storageRelPath: string | null;
  deletedAt: string | null;
}

interface StoredReport extends ReportRecord {
  storageRelPath: string;
}

interface DatabaseShape {
  users: StoredUser[];
  settings: UserSettings[];
  workspaces: StoredWorkspace[];
  workspaceMembers: WorkspaceMember[];
  collections: CollectionRecord[];
  sources: StoredSource[];
  pages: SourcePageRecord[];
  chunks: IndexedChunk[];
  jobs: JobRecord[];
  websites: WebsiteSource[];
  threads: ChatThread[];
  messages: ChatMessage[];
  savedAnswers: SavedAnswer[];
  savedPrompts: SavedPrompt[];
  templates: WorkspaceTemplate[];
  reports: StoredReport[];
  auditEvents: AuditEventRecord[];
}

const DATA_ROOT = path.resolve(process.cwd(), '.knowlix-data');
const STORE_PATH = path.join(DATA_ROOT, 'store.json');
const FILES_ROOT = path.join(DATA_ROOT, 'files');
const EXPORTS_ROOT = path.join(DATA_ROOT, 'exports');

const LEGACY_STORE_PATH = path.resolve(process.cwd(), '.caseleaf-data', 'store.json');

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB
export const OPERATOR_CONTACT = process.env.OPERATOR_CONTACT || 'support@knowlix.example';

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY &&
      process.env.SUPABASE_SECRET_KEY
  );
}

const DEFAULT_TEMPLATES: WorkspaceTemplate[] = [
  {
    id: 'tpl-exec-summary',
    userId: null,
    title: 'Executive Summary & Key Facts',
    category: 'summary',
    occupations: ['general', 'operations', 'finance', 'sales', 'hr'],
    description: 'Produces a concise direct answer, key metrics with units, document dates, and open questions.',
    promptTemplate:
      'Summarize the selected documents for a busy decision-maker. Start with a 3-sentence takeaway, list verified facts/numbers with exact units and dates in a compact table, separate draft/unverified claims from approved records, and highlight missing information.',
    isSystem: true,
  },
  {
    id: 'tpl-compare-versions',
    userId: null,
    title: 'Document Comparison & Contradictions',
    category: 'comparison',
    occupations: ['manufacturing', 'engineering', 'construction', 'operations', 'finance', 'general'],
    description: 'Compares revisions, drafts vs. approved addenda, thresholds, tolerances, and conflicting terms.',
    promptTemplate:
      'Compare all selected documents side by side in a Markdown table. Flag every contradiction (such as updated pressure/temperature limits, maintenance intervals, prices, dates, or policy rules), state which record is approved vs. draft, and cite exact excerpts.',
    isSystem: true,
  },
  {
    id: 'tpl-action-items',
    userId: null,
    title: 'Action Items & Owners Extraction',
    category: 'actions',
    occupations: ['operations', 'construction', 'customer_support', 'hr', 'sales', 'general'],
    description: 'Extracts required tasks, owners, deadlines, safety gates, and unassigned items marked honestly.',
    promptTemplate:
      'Extract all action items, checklists, maintenance tasks, approvals, and deadlines stated in the selected documents. Mark any missing owner or deadline as "Not stated in source" rather than guessing. Include citations for every item.',
    isSystem: true,
  },
  {
    id: 'tpl-risk-gaps',
    userId: null,
    title: 'Risks, Gaps & Review Flags',
    category: 'risk',
    occupations: ['manufacturing', 'engineering', 'healthcare_admin', 'finance', 'construction'],
    description: 'Identifies unclear scanned figures, missing specifications, exceptions, warnings, and unverified drafts.',
    promptTemplate:
      'Identify operational risks, missing parameters, exceptions/warnings, unclear OCR figures, and conflicting records across the selected sources. Clearly note where qualified human review is required before taking action.',
    isSystem: true,
  },
  {
    id: 'tpl-onboarding-brief',
    userId: null,
    title: 'Onboarding & Plain-Language Guide',
    category: 'onboarding',
    occupations: ['education', 'hr', 'customer_support', 'research', 'general'],
    description: 'Explains procedures, policies, or research notes clearly for a newcomer without losing technical precision.',
    promptTemplate:
      'Explain these documents clearly for someone joining the team today: (1) purpose and scope, (2) step-by-step workflow or core rules, (3) key exceptions or things NOT to do, and (4) common questions answered from the sources.',
    isSystem: true,
  },
  {
    id: 'tpl-report-draft',
    userId: null,
    title: 'Structured Brief & Report Draft',
    category: 'report',
    occupations: ['research', 'finance', 'healthcare_admin', 'education', 'sales', 'general'],
    description: 'Drafts a clean, citation-backed brief suitable for PDF, DOCX, or Markdown export.',
    promptTemplate:
      'Draft a structured report from the selected sources with sections: Executive Overview, Verified Findings (table), Conflicting or Unverified Evidence, Recommended Human Follow-Ups, and Open Data Gaps. Cite every factual statement.',
    isSystem: true,
  },
];

function emptyDb(): DatabaseShape {
  return {
    users: [],
    settings: [],
    workspaces: [],
    workspaceMembers: [],
    collections: [],
    sources: [],
    pages: [],
    chunks: [],
    jobs: [],
    websites: [],
    threads: [],
    messages: [],
    savedAnswers: [],
    savedPrompts: [],
    templates: [...DEFAULT_TEMPLATES],
    reports: [],
    auditEvents: [],
  };
}

let dbCache: DatabaseShape | null = null;
let jobRunnerTimer: NodeJS.Timeout | null = null;
let isProcessingJob = false;

function ensureDirs(): void {
  fs.mkdirSync(FILES_ROOT, { recursive: true });
  fs.mkdirSync(EXPORTS_ROOT, { recursive: true });
}

function defaultSettings(userId: string): UserSettings {
  return {
    userId,
    selectedModel: DEFAULT_GEMINI_MODEL,
    preferredLanguage: 'en',
    citationStyle: 'inline-compact',
    theme: 'light',
    locale: 'en-GB',
    timezone: 'UTC',
    currency: 'USD',
    unitSystem: 'metric',
    dateFormat: 'iso',
    privacy: {
      analyticsEnabled: false,
      crashDiagnosticsEnabled: false,
      acknowledgedTermsAt: new Date().toISOString(),
    },
  };
}

/**
 * Safely migrate legacy store data into Knowlix AI shape so existing users never lose data.
 */
function migrateLegacyIfNeeded(raw: Record<string, unknown>): DatabaseShape {
  const base = emptyDb();
  const rawUsers = Array.isArray(raw.users) ? raw.users : [];
  base.users = rawUsers.map((u: Record<string, unknown>) => ({
    id: String(u.id),
    email: String(u.email),
    fullName: String(u.fullName || 'Workspace User'),
    occupation: (u.occupation as OccupationDomain) || 'general',
    organization: String(u.organization || u.barOrInstitution || ''),
    preferredLanguage: (u.preferredLanguage as UserPublic['preferredLanguage']) || 'en',
    emailConfirmed: Boolean(u.emailConfirmed ?? true),
    createdAt: String(u.createdAt || new Date().toISOString()),
    passwordHash: String(u.passwordHash || ''),
  }));

  const rawSettings = Array.isArray(raw.settings) ? raw.settings : [];
  base.settings = rawSettings.map((s: Record<string, unknown>) => ({
    ...defaultSettings(String(s.userId)),
    selectedModel: String(s.selectedModel || DEFAULT_GEMINI_MODEL),
    preferredLanguage: (s.preferredLanguage as UserSettings['preferredLanguage']) || 'en',
    citationStyle: s.citationStyle === 'footnote' ? 'footnote' : 'inline-compact',
    theme: s.theme === 'dark' || s.theme === 'system' ? s.theme : 'light',
    locale: String(s.locale || 'en-GB'),
    timezone: String(s.timezone || 'UTC'),
    currency: String(s.currency || 'USD'),
    unitSystem: s.unitSystem === 'imperial' ? 'imperial' : 'metric',
    dateFormat: s.dateFormat === 'locale' ? 'locale' : 'iso',
    privacy: (s.privacy as UserSettings['privacy']) || defaultSettings(String(s.userId)).privacy,
  }));

  const rawWorkspaces = Array.isArray(raw.workspaces)
    ? raw.workspaces
    : Array.isArray(raw.cases)
    ? raw.cases
    : [];
  base.workspaces = rawWorkspaces.map((w: Record<string, unknown>) => ({
    id: String(w.id),
    ownerId: String(w.ownerId),
    name: String(w.name || w.title || 'Workspace'),
    description: String(w.description || ''),
    workspaceType: (w.workspaceType as WorkspaceType) || 'personal',
    occupation: (w.occupation as OccupationDomain) || 'general',
    region: String(w.region || w.jurisdiction || 'Global'),
    department: String(w.department || w.courtOrForum || ''),
    referenceCode: String(w.referenceCode || w.matterNumber || ''),
    retentionDays: typeof w.retentionDays === 'number' ? w.retentionDays : 0,
    isSample: Boolean(w.isSample),
    createdAt: String(w.createdAt || new Date().toISOString()),
    updatedAt: String(w.updatedAt || new Date().toISOString()),
  }));

  const rawMembers = Array.isArray(raw.workspaceMembers)
    ? raw.workspaceMembers
    : Array.isArray(raw.caseMembers)
    ? raw.caseMembers
    : [];
  base.workspaceMembers = rawMembers.map((m: Record<string, unknown>) => ({
    workspaceId: String(m.workspaceId || m.caseId),
    userId: String(m.userId),
    role: ((m.role || m.memberRole) as WorkspaceRole) || 'owner',
    addedAt: String(m.addedAt || new Date().toISOString()),
  }));

  base.collections = (Array.isArray(raw.collections) ? raw.collections : []).map((c: Record<string, unknown>) => ({
    id: String(c.id),
    workspaceId: String(c.workspaceId || c.caseId),
    name: String(c.name),
    description: String(c.description || ''),
    createdAt: String(c.createdAt || new Date().toISOString()),
  }));

  base.sources = (Array.isArray(raw.sources) ? raw.sources : []).map((s: Record<string, unknown>) => ({
    id: String(s.id),
    workspaceId: String(s.workspaceId || s.caseId),
    collectionId: s.collectionId ? String(s.collectionId) : null,
    uploadedBy: String(s.uploadedBy || ''),
    title: String(s.title),
    fileName: String(s.fileName),
    sourceKind: (s.sourceKind as SourceKind) || 'text',
    docCategory: (s.docCategory as SourceRecord['docCategory']) || 'reference_note',
    mimeType: String(s.mimeType || 'text/plain'),
    fileSize: Number(s.fileSize || 0),
    sha256Hash: String(s.sha256Hash || ''),
    region: String(s.region || s.jurisdiction || 'Global'),
    documentDate: s.documentDate ? String(s.documentDate) : null,
    tags: Array.isArray(s.tags) ? s.tags.map(String) : [],
    currentVersion: Number(s.currentVersion || 1),
    versions: Array.isArray(s.versions) ? (s.versions as SourceRecord['versions']) : [],
    status: (s.status as SourceRecord['status']) || 'ready',
    progressPct: Number(s.progressPct ?? 100),
    errorMessage: s.errorMessage ? String(s.errorMessage) : null,
    isSelected: Boolean(s.isSelected ?? true),
    approvalStatus:
      s.approvalStatus === 'verified' || s.approvalStatus === 'draft' || s.approvalStatus === 'unverified'
        ? s.approvalStatus
        : s.isSigned === true
        ? 'verified'
        : s.isSigned === false
        ? 'draft'
        : 'unverified',
    hasUncertainFields: Boolean(s.hasUncertainFields),
    uncertainNotes: Array.isArray(s.uncertainNotes) ? (s.uncertainNotes as SourceRecord['uncertainNotes']) : [],
    pageCount: Number(s.pageCount || 1),
    chunkCount: Number(s.chunkCount || 0),
    embeddingModel: s.embeddingModel ? String(s.embeddingModel) : null,
    embeddingVersion: s.embeddingVersion ? String(s.embeddingVersion) : null,
    embeddedChunkCount: Number(s.embeddedChunkCount || 0),
    duplicateOf: s.duplicateOf ? String(s.duplicateOf) : null,
    hasBinaryFile: Boolean(s.hasBinaryFile),
    sourceUrl: s.sourceUrl ? String(s.sourceUrl) : null,
    storageRelPath: s.storageRelPath ? String(s.storageRelPath) : null,
    deletedAt: s.deletedAt ? String(s.deletedAt) : null,
    createdAt: String(s.createdAt || new Date().toISOString()),
    updatedAt: String(s.updatedAt || new Date().toISOString()),
  }));

  base.pages = (Array.isArray(raw.pages) ? raw.pages : []).map((p: Record<string, unknown>) => ({
    id: String(p.id),
    sourceId: String(p.sourceId),
    workspaceId: String(p.workspaceId || p.caseId),
    versionNumber: Number(p.versionNumber || 1),
    pageNumber: Number(p.pageNumber || 1),
    sheetName: p.sheetName ? String(p.sheetName) : null,
    sectionPath: String(p.sectionPath || `Page ${Number(p.pageNumber || 1)}`),
    rawText: String(p.rawText || ''),
    cleanedText: String(p.cleanedText || ''),
    ocrUsed: Boolean(p.ocrUsed),
    lowConfidence: Boolean(p.lowConfidence ?? Number(p.qualityScore ?? 1) < 0.6),
    qualityScore: Number(p.qualityScore ?? 0.9),
    suppressedNoise: Array.isArray(p.suppressedNoise) ? p.suppressedNoise.map(String) : [],
    uncertainSpans: Array.isArray(p.uncertainSpans) ? (p.uncertainSpans as SourcePageRecord['uncertainSpans']) : [],
    mediaStartSec: typeof p.mediaStartSec === 'number' ? p.mediaStartSec : null,
    mediaEndSec: typeof p.mediaEndSec === 'number' ? p.mediaEndSec : null,
    width: typeof p.width === 'number' ? p.width : null,
    height: typeof p.height === 'number' ? p.height : null,
    textBoxes: Array.isArray(p.textBoxes) ? (p.textBoxes as SourcePageRecord['textBoxes']) : [],
    userCorrected: Boolean(p.userCorrected),
  }));

  base.chunks = (Array.isArray(raw.chunks) ? raw.chunks : []).map((ch: Record<string, unknown>) => ({
    id: String(ch.id),
    evidenceId: String(ch.evidenceId),
    sourceId: String(ch.sourceId),
    workspaceId: String(ch.workspaceId || ch.caseId),
    sourceTitle: String(ch.sourceTitle),
    sourceKind: (ch.sourceKind as SourceKind) || 'text',
    docCategory: (ch.docCategory as IndexedChunk['docCategory']) || 'reference_note',
    region: String(ch.region || ch.jurisdiction || 'Global'),
    documentDate: ch.documentDate ? String(ch.documentDate) : null,
    versionNumber: Number(ch.versionNumber || 1),
    pageNumber: Number(ch.pageNumber || 1),
    chunkIndex: Number(ch.chunkIndex || 0),
    sheetName: ch.sheetName ? String(ch.sheetName) : null,
    sectionPath: String(ch.sectionPath || ch.clauseRef || `Page ${Number(ch.pageNumber || 1)}`),
    sectionRef: String(ch.sectionRef || ch.clauseRef || `Page ${Number(ch.pageNumber || 1)}`),
    rawExcerpt: String(ch.rawExcerpt || ''),
    cleanedExcerpt: String(ch.cleanedExcerpt || ''),
    startOffset: Number(ch.startOffset || 0),
    endOffset: Number(ch.endOffset || 0),
    bbox: (ch.bbox as IndexedChunk['bbox']) || null,
    mediaStartSec: typeof ch.mediaStartSec === 'number' ? ch.mediaStartSec : null,
    mediaEndSec: typeof ch.mediaEndSec === 'number' ? ch.mediaEndSec : null,
    hasException: Boolean(ch.hasException ?? ch.hasProviso),
    hasNegation: Boolean(ch.hasNegation),
    approvalStatus:
      ch.approvalStatus === 'verified' || ch.approvalStatus === 'draft' || ch.approvalStatus === 'unverified'
        ? ch.approvalStatus
        : ch.isSigned === true
        ? 'verified'
        : ch.isSigned === false
        ? 'draft'
        : 'unverified',
    embeddingModel: ch.embeddingModel ? String(ch.embeddingModel) : null,
    embeddingVersion: ch.embeddingVersion ? String(ch.embeddingVersion) : null,
    embedding: Array.isArray(ch.embedding) ? (ch.embedding as number[]) : null,
  }));

  base.jobs = (Array.isArray(raw.jobs) ? raw.jobs : []).map((j: Record<string, unknown>) => ({
    id: String(j.id),
    workspaceId: String(j.workspaceId || j.caseId),
    sourceId: String(j.sourceId),
    requestedByUserId: j.requestedByUserId ? String(j.requestedByUserId) : null,
    jobType: (j.jobType as JobRecord['jobType']) || 'ingest',
    status: (j.status as JobRecord['status']) || 'completed',
    currentStep: String(j.currentStep || 'ready'),
    attempts: Number(j.attempts || 0),
    maxAttempts: Number(j.maxAttempts || 3),
    cursorPage: Number(j.cursorPage || 0),
    totalPages: Number(j.totalPages || 0),
    batchSize: Number(j.batchSize || 5),
    lastError: j.lastError ? String(j.lastError) : null,
    updatedAt: String(j.updatedAt || new Date().toISOString()),
  }));

  base.websites = (Array.isArray(raw.websites) ? raw.websites : []).map((w: Record<string, unknown>) => ({
    ...(w as unknown as WebsiteSource),
    workspaceId: String(w.workspaceId || w.caseId),
  }));

  base.threads = (Array.isArray(raw.threads) ? raw.threads : []).map((t: Record<string, unknown>) => ({
    id: String(t.id),
    workspaceId: String(t.workspaceId || t.caseId),
    userId: String(t.userId),
    title: String(t.title || 'New Chat'),
    selectedSourceIds: Array.isArray(t.selectedSourceIds) ? t.selectedSourceIds.map(String) : [],
    scopeMode: t.scopeMode === 'whole_workspace' ? 'whole_workspace' : 'selected_sources',
    createdAt: String(t.createdAt || new Date().toISOString()),
    updatedAt: String(t.updatedAt || new Date().toISOString()),
  }));

  base.messages = (Array.isArray(raw.messages) ? raw.messages : []).map((m: Record<string, unknown>) => ({
    ...(m as unknown as ChatMessage),
    workspaceId: String(m.workspaceId || m.caseId),
    weakEvidence: Boolean(m.weakEvidence),
    aiGeneratedLabel: Boolean(m.aiGeneratedLabel ?? m.mode === 'gemini'),
  }));

  base.savedAnswers = (Array.isArray(raw.savedAnswers) ? raw.savedAnswers : []).map((sa: Record<string, unknown>) => ({
    ...(sa as unknown as SavedAnswer),
    workspaceId: String(sa.workspaceId || sa.caseId),
    sharedWithWorkspace: Boolean(sa.sharedWithWorkspace),
  }));

  base.savedPrompts = Array.isArray(raw.savedPrompts) ? (raw.savedPrompts as SavedPrompt[]) : [];

  const customTemplates = (Array.isArray(raw.templates) ? raw.templates : []).filter(
    (t: Record<string, unknown>) => !t.isSystem
  ) as WorkspaceTemplate[];
  base.templates = [...DEFAULT_TEMPLATES, ...customTemplates];

  base.reports = (Array.isArray(raw.reports) ? raw.reports : []).map((r: Record<string, unknown>) => ({
    ...(r as unknown as StoredReport),
    workspaceId: String(r.workspaceId || r.caseId),
    aiGenerated: Boolean(r.aiGenerated ?? true),
  }));

  base.auditEvents = Array.isArray(raw.auditEvents) ? (raw.auditEvents as AuditEventRecord[]) : [];

  return base;
}

export function getDb(): DatabaseShape {
  if (dbCache) return dbCache;
  ensureDirs();
  if (fs.existsSync(STORE_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as Record<string, unknown>;
      dbCache = migrateLegacyIfNeeded(raw);
      return dbCache;
    } catch {
      dbCache = emptyDb();
      return dbCache;
    }
  }
  if (fs.existsSync(LEGACY_STORE_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(LEGACY_STORE_PATH, 'utf8')) as Record<string, unknown>;
      dbCache = migrateLegacyIfNeeded(raw);
      persistDb();
      safeLog('info', 'legacy_store_migrated', { users: dbCache.users.length, workspaces: dbCache.workspaces.length });
      return dbCache;
    } catch {
      // fall through
    }
  }
  dbCache = emptyDb();
  persistDb();
  return dbCache;
}

export function resetDbCacheForTests(): void {
  dbCache = null;
}

export function persistDb(): void {
  if (!dbCache) return;
  ensureDirs();
  const tmp = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(dbCache), 'utf8');
  fs.renameSync(tmp, STORE_PATH);
}

export function logAuditEvent(params: {
  workspaceId: string | null;
  userId: string;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  summary: string;
}): void {
  const db = getDb();
  db.auditEvents.push({
    id: crypto.randomUUID(),
    workspaceId: params.workspaceId,
    userId: params.userId,
    action: params.action,
    resourceType: params.resourceType,
    resourceId: params.resourceId || null,
    summary: params.summary.slice(0, 180),
    createdAt: new Date().toISOString(),
  });
  if (db.auditEvents.length > 2000) {
    db.auditEvents = db.auditEvents.slice(-1500);
  }
  safeLog('info', params.action, {
    workspaceId: params.workspaceId,
    userId: params.userId,
    resourceType: params.resourceType,
  });
}

// =============================================================================
// Users, Settings, Export & Account Deletion
// =============================================================================

export function toPublicUser(u: StoredUser): UserPublic {
  return {
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    occupation: u.occupation,
    organization: u.organization,
    preferredLanguage: u.preferredLanguage,
    emailConfirmed: u.emailConfirmed,
    createdAt: u.createdAt,
  };
}

export function getOrCreateSettings(userId: string): UserSettings {
  const db = getDb();
  let s = db.settings.find((item) => item.userId === userId);
  if (!s) {
    s = defaultSettings(userId);
    db.settings.push(s);
    persistDb();
  }
  return s;
}

export function updateSettings(
  userId: string,
  patch: Partial<
    Pick<
      UserSettings,
      'selectedModel' | 'preferredLanguage' | 'citationStyle' | 'theme' | 'locale' | 'timezone' | 'currency' | 'unitSystem' | 'dateFormat'
    >
  > & { privacy?: Partial<UserSettings['privacy']> }
): UserSettings {
  const s = getOrCreateSettings(userId);
  if (patch.selectedModel) s.selectedModel = patch.selectedModel;
  if (patch.preferredLanguage) s.preferredLanguage = patch.preferredLanguage;
  if (patch.citationStyle) s.citationStyle = patch.citationStyle;
  if (patch.theme) s.theme = patch.theme;
  if (patch.locale) s.locale = patch.locale.slice(0, 20);
  if (patch.timezone) s.timezone = patch.timezone.slice(0, 60);
  if (patch.currency) s.currency = patch.currency.slice(0, 6).toUpperCase();
  if (patch.unitSystem) s.unitSystem = patch.unitSystem;
  if (patch.dateFormat) s.dateFormat = patch.dateFormat;
  if (patch.privacy) {
    s.privacy = {
      ...s.privacy,
      ...patch.privacy,
    };
  }
  persistDb();
  return s;
}

export function findUserByEmail(email: string): StoredUser | undefined {
  const norm = email.trim().toLowerCase();
  return getDb().users.find((u) => u.email.toLowerCase() === norm);
}

export function findUserById(id: string): StoredUser | undefined {
  return getDb().users.find((u) => u.id === id);
}

export function createUser(params: {
  email: string;
  password: string;
  fullName: string;
  occupation?: OccupationDomain;
  organization?: string;
}): StoredUser {
  const db = getDb();
  const norm = params.email.trim().toLowerCase();
  if (db.users.some((u) => u.email.toLowerCase() === norm)) {
    throw new Error('An account with this email already exists.');
  }
  const user: StoredUser = {
    id: crypto.randomUUID(),
    email: norm,
    fullName: params.fullName.trim() || norm.split('@')[0],
    occupation: params.occupation || 'general',
    organization: (params.organization || '').trim(),
    preferredLanguage: 'en',
    emailConfirmed: true,
    createdAt: new Date().toISOString(),
    passwordHash: hashPassword(params.password),
  };
  db.users.push(user);
  logAuditEvent({
    workspaceId: null,
    userId: user.id,
    action: 'account_created',
    resourceType: 'user',
    resourceId: user.id,
    summary: 'User account registered.',
  });
  persistDb();
  return user;
}

export function updateUserPassword(userId: string, newPassword: string): void {
  const u = findUserById(userId);
  if (!u) throw new Error('User not found.');
  u.passwordHash = hashPassword(newPassword);
  logAuditEvent({
    workspaceId: null,
    userId,
    action: 'password_updated',
    resourceType: 'user',
    resourceId: userId,
    summary: 'Account password changed.',
  });
  persistDb();
}

export function updateUserProfile(
  userId: string,
  patch: Partial<Pick<StoredUser, 'fullName' | 'occupation' | 'organization' | 'preferredLanguage'>>
): UserPublic {
  const u = findUserById(userId);
  if (!u) throw new Error('User not found.');
  if (typeof patch.fullName === 'string') u.fullName = patch.fullName.trim();
  if (patch.occupation) u.occupation = patch.occupation;
  if (typeof patch.organization === 'string') u.organization = patch.organization.trim();
  if (patch.preferredLanguage) u.preferredLanguage = patch.preferredLanguage;
  persistDb();
  return toPublicUser(u);
}

/**
 * Full portable user data export (never includes passwordHash or internal storage paths).
 */
export function buildUserDataExport(userId: string): Record<string, unknown> {
  const db = getDb();
  const user = findUserById(userId);
  if (!user) throw new Error('User not found.');
  const workspaces = listUserWorkspaces(userId);
  const wsIds = new Set(workspaces.map((w) => w.id));

  return {
    exportedAt: new Date().toISOString(),
    product: 'Knowlix AI',
    account: toPublicUser(user),
    settings: getOrCreateSettings(userId),
    workspaces,
    collections: db.collections.filter((c) => wsIds.has(c.workspaceId)),
    sources: db.sources
      .filter((s) => wsIds.has(s.workspaceId) && !s.deletedAt)
      .map(publicSource),
    threads: db.threads.filter((t) => wsIds.has(t.workspaceId) && t.userId === userId),
    messages: db.messages.filter((m) => wsIds.has(m.workspaceId) && m.userId === userId),
    savedAnswers: db.savedAnswers.filter((sa) => sa.userId === userId),
    savedPrompts: db.savedPrompts.filter((sp) => sp.userId === userId),
    customTemplates: db.templates.filter((t) => t.userId === userId && !t.isSystem),
    reports: db.reports
      .filter((r) => r.userId === userId)
      .map(({ storageRelPath: _rel, ...rest }) => rest),
  };
}

/**
 * Permanent account deletion: deletes owned workspaces & files, removes memberships,
 * and purges personal chats, saved answers, prompts, settings, and account profile.
 */
export function deleteUserAccount(userId: string): void {
  const db = getDb();
  const owned = db.workspaces.filter((w) => w.ownerId === userId);
  for (const ws of owned) {
    deleteWorkspace(ws.id, userId);
  }
  db.workspaceMembers = db.workspaceMembers.filter((m) => m.userId !== userId);
  db.threads = db.threads.filter((t) => t.userId !== userId);
  db.messages = db.messages.filter((m) => m.userId !== userId);
  db.savedAnswers = db.savedAnswers.filter((sa) => sa.userId !== userId);
  db.savedPrompts = db.savedPrompts.filter((sp) => sp.userId !== userId);
  db.templates = db.templates.filter((t) => t.userId !== userId);
  db.settings = db.settings.filter((s) => s.userId !== userId);
  db.auditEvents = db.auditEvents.filter((e) => e.userId !== userId);
  db.users = db.users.filter((u) => u.id !== userId);
  safeLog('info', 'account_deleted', { userId });
  persistDb();
}

// =============================================================================
// Authorization / Multi-Tenant Workspace Isolation & RBAC (owner/admin/editor/viewer)
// =============================================================================

export function getMemberRole(workspaceId: string, userId: string): WorkspaceRole | null {
  const m = getDb().workspaceMembers.find((wm) => wm.workspaceId === workspaceId && wm.userId === userId);
  return m ? m.role : null;
}

export function requireWorkspaceMember(workspaceId: string, userId: string): StoredWorkspace {
  const db = getDb();
  const ws = db.workspaces.find((item) => item.id === workspaceId);
  if (!ws) throw new Error('Workspace not found or access denied.');
  const role = getMemberRole(workspaceId, userId);
  if (!role) throw new Error('Workspace not found or access denied.');
  return ws;
}

export function requireWorkspaceEditor(workspaceId: string, userId: string): StoredWorkspace {
  const ws = requireWorkspaceMember(workspaceId, userId);
  const role = getMemberRole(workspaceId, userId);
  if (role !== 'owner' && role !== 'admin' && role !== 'editor') {
    throw new Error('You have read-only viewer access to this workspace.');
  }
  return ws;
}

export function requireWorkspaceAdmin(workspaceId: string, userId: string): StoredWorkspace {
  const ws = requireWorkspaceMember(workspaceId, userId);
  const role = getMemberRole(workspaceId, userId);
  if (role !== 'owner' && role !== 'admin') {
    throw new Error('Only workspace owners or admins can manage members and retention settings.');
  }
  return ws;
}

export function listUserWorkspaces(userId: string): WorkspaceRecord[] {
  const db = getDb();
  const memberships = db.workspaceMembers.filter((m) => m.userId === userId);
  const results: WorkspaceRecord[] = [];
  for (const m of memberships) {
    const ws = db.workspaces.find((item) => item.id === m.workspaceId);
    if (!ws) continue;
    const sourceCount = db.sources.filter((s) => s.workspaceId === ws.id && !s.deletedAt).length;
    const memberCount = db.workspaceMembers.filter((wm) => wm.workspaceId === ws.id).length;
    results.push({ ...ws, memberRole: m.role, sourceCount, memberCount });
  }
  return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function listWorkspaceMembers(workspaceId: string, userId: string): WorkspaceMemberRecord[] {
  requireWorkspaceMember(workspaceId, userId);
  const db = getDb();
  return db.workspaceMembers
    .filter((wm) => wm.workspaceId === workspaceId)
    .map((wm) => {
      const u = findUserById(wm.userId);
      return {
        workspaceId: wm.workspaceId,
        userId: wm.userId,
        email: u?.email || 'removed-user',
        fullName: u?.fullName || 'Workspace Member',
        role: wm.role,
        addedAt: wm.addedAt,
      };
    });
}

export function inviteWorkspaceMember(
  workspaceId: string,
  actingUserId: string,
  email: string,
  role: WorkspaceRole
): WorkspaceMemberRecord {
  requireWorkspaceAdmin(workspaceId, actingUserId);
  if (role === 'owner') {
    throw new Error('Cannot assign owner role directly via invite.');
  }
  const targetUser = findUserByEmail(email);
  if (!targetUser) {
    throw new Error('No registered Knowlix AI account matches that email address yet.');
  }
  const db = getDb();
  const existing = db.workspaceMembers.find(
    (wm) => wm.workspaceId === workspaceId && wm.userId === targetUser.id
  );
  if (existing) {
    if (existing.role === 'owner') {
      throw new Error('The workspace owner role cannot be modified.');
    }
    existing.role = role;
    persistDb();
    return {
      workspaceId,
      userId: targetUser.id,
      email: targetUser.email,
      fullName: targetUser.fullName,
      role,
      addedAt: existing.addedAt,
    };
  }
  const now = new Date().toISOString();
  db.workspaceMembers.push({ workspaceId, userId: targetUser.id, role, addedAt: now });
  logAuditEvent({
    workspaceId,
    userId: actingUserId,
    action: 'member_added',
    resourceType: 'workspace_member',
    resourceId: targetUser.id,
    summary: `Added workspace member with role ${role}.`,
  });
  persistDb();
  return {
    workspaceId,
    userId: targetUser.id,
    email: targetUser.email,
    fullName: targetUser.fullName,
    role,
    addedAt: now,
  };
}

export function removeWorkspaceMember(
  workspaceId: string,
  actingUserId: string,
  targetUserId: string
): void {
  const ws = requireWorkspaceAdmin(workspaceId, actingUserId);
  if (ws.ownerId === targetUserId) {
    throw new Error('The workspace owner cannot be removed.');
  }
  const db = getDb();
  db.workspaceMembers = db.workspaceMembers.filter(
    (wm) => !(wm.workspaceId === workspaceId && wm.userId === targetUserId)
  );
  logAuditEvent({
    workspaceId,
    userId: actingUserId,
    action: 'member_removed',
    resourceType: 'workspace_member',
    resourceId: targetUserId,
    summary: 'Removed workspace member.',
  });
  persistDb();
}

export function createWorkspace(
  userId: string,
  input: {
    name: string;
    description?: string;
    workspaceType?: WorkspaceType;
    occupation?: OccupationDomain;
    region?: string;
    department?: string;
    referenceCode?: string;
    retentionDays?: number;
    isSample?: boolean;
  }
): WorkspaceRecord {
  const db = getDb();
  const now = new Date().toISOString();
  const ws: StoredWorkspace = {
    id: crypto.randomUUID(),
    ownerId: userId,
    name: input.name.trim(),
    description: (input.description || '').trim(),
    workspaceType: input.workspaceType || 'personal',
    occupation: input.occupation || 'general',
    region: (input.region || 'Global').trim(),
    department: (input.department || '').trim(),
    referenceCode: (input.referenceCode || '').trim(),
    retentionDays: Math.max(0, Math.min(3650, input.retentionDays ?? 0)),
    isSample: Boolean(input.isSample),
    createdAt: now,
    updatedAt: now,
  };
  db.workspaces.push(ws);
  db.workspaceMembers.push({ workspaceId: ws.id, userId, role: 'owner', addedAt: now });
  logAuditEvent({
    workspaceId: ws.id,
    userId,
    action: 'workspace_created',
    resourceType: 'workspace',
    resourceId: ws.id,
    summary: `Created ${ws.workspaceType} workspace (${ws.occupation}).`,
  });
  persistDb();
  return { ...ws, memberRole: 'owner', sourceCount: 0, memberCount: 1 };
}

export function updateWorkspace(
  workspaceId: string,
  userId: string,
  patch: Partial<Pick<StoredWorkspace, 'name' | 'description' | 'workspaceType' | 'occupation' | 'region' | 'department' | 'referenceCode' | 'retentionDays'>>
): WorkspaceRecord {
  const ws = requireWorkspaceAdmin(workspaceId, userId);
  if (patch.name) ws.name = patch.name.trim();
  if (typeof patch.description === 'string') ws.description = patch.description.trim();
  if (patch.workspaceType) ws.workspaceType = patch.workspaceType;
  if (patch.occupation) ws.occupation = patch.occupation;
  if (patch.region) ws.region = patch.region.trim();
  if (typeof patch.department === 'string') ws.department = patch.department.trim();
  if (typeof patch.referenceCode === 'string') ws.referenceCode = patch.referenceCode.trim();
  if (typeof patch.retentionDays === 'number') {
    ws.retentionDays = Math.max(0, Math.min(3650, patch.retentionDays));
  }
  ws.updatedAt = new Date().toISOString();
  persistDb();
  const db = getDb();
  return {
    ...ws,
    memberRole: getMemberRole(workspaceId, userId) || 'owner',
    sourceCount: db.sources.filter((s) => s.workspaceId === workspaceId && !s.deletedAt).length,
    memberCount: db.workspaceMembers.filter((m) => m.workspaceId === workspaceId).length,
  };
}

export function deleteWorkspace(workspaceId: string, userId: string): void {
  const db = getDb();
  const ws = requireWorkspaceMember(workspaceId, userId);
  if (ws.ownerId !== userId) {
    throw new Error('Only the workspace owner can delete this workspace.');
  }
  for (const s of db.sources.filter((x) => x.workspaceId === workspaceId)) {
    removeSourceBinary(s.storageRelPath);
  }
  for (const r of db.reports.filter((x) => x.workspaceId === workspaceId)) {
    removeExportBinary(r.storageRelPath);
  }
  db.sources = db.sources.filter((s) => s.workspaceId !== workspaceId);
  db.pages = db.pages.filter((p) => p.workspaceId !== workspaceId);
  db.chunks = db.chunks.filter((ch) => ch.workspaceId !== workspaceId);
  db.jobs = db.jobs.filter((j) => j.workspaceId !== workspaceId);
  db.collections = db.collections.filter((col) => col.workspaceId !== workspaceId);
  db.websites = db.websites.filter((w) => w.workspaceId !== workspaceId);
  db.threads = db.threads.filter((t) => t.workspaceId !== workspaceId);
  db.messages = db.messages.filter((m) => m.workspaceId !== workspaceId);
  db.savedAnswers = db.savedAnswers.filter((sa) => sa.workspaceId !== workspaceId);
  db.savedPrompts = db.savedPrompts.filter((sp) => sp.workspaceId !== workspaceId);
  db.reports = db.reports.filter((r) => r.workspaceId !== workspaceId);
  db.workspaceMembers = db.workspaceMembers.filter((wm) => wm.workspaceId !== workspaceId);
  db.auditEvents = db.auditEvents.filter((ae) => ae.workspaceId !== workspaceId);
  db.workspaces = db.workspaces.filter((item) => item.id !== workspaceId);
  persistDb();
}

export function getWorkspaceDashboard(workspaceId: string, userId: string): DashboardSummary {
  requireWorkspaceMember(workspaceId, userId);
  const db = getDb();
  const sources = db.sources
    .filter((s) => s.workspaceId === workspaceId && !s.deletedAt)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const activeVersionBySource = new Map(sources.map((s) => [s.id, s.currentVersion]));
  const wsChunks = db.chunks.filter(
    (ch) => ch.workspaceId === workspaceId && activeVersionBySource.get(ch.sourceId) === ch.versionNumber
  );
  const wsThreads = db.threads
    .filter((t) => t.workspaceId === workspaceId && t.userId === userId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return {
    totalSources: sources.length,
    readySources: sources.filter((s) => s.status === 'ready').length,
    processingSources: sources.filter((s) => s.status === 'queued' || s.status === 'extracting' || s.status === 'embedding' || s.status === 'ocr_review').length,
    flaggedSources: sources.filter((s) => s.hasUncertainFields || s.status === 'failed').length,
    totalChunks: wsChunks.length,
    embeddedChunks: wsChunks.filter((c) => Array.isArray(c.embedding) && c.embedding.length > 0).length,
    totalThreads: wsThreads.length,
    savedAnswers: db.savedAnswers.filter((sa) => sa.workspaceId === workspaceId && (sa.userId === userId || sa.sharedWithWorkspace)).length,
    reportsGenerated: db.reports.filter((r) => r.workspaceId === workspaceId).length,
    activeJobs: db.jobs.filter((j) => j.workspaceId === workspaceId && (j.status === 'queued' || j.status === 'running')).length,
    recentThreads: wsThreads.slice(0, 5),
    recentSources: sources.slice(0, 5).map(publicSource),
  };
}

// =============================================================================
// Private File Storage Helpers (Path Confined)
// =============================================================================

export function writeSourceBinary(workspaceId: string, sourceId: string, version: number, fileName: string, buffer: Buffer): string {
  const safeName = sanitizeFileName(fileName);
  const rel = path.join(workspaceId, sourceId, `v${version}`, safeName);
  const full = safeResolveWithin(FILES_ROOT, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, buffer);
  return rel;
}

export function readSourceBinary(storageRelPath: string | null): Buffer | null {
  if (!storageRelPath) return null;
  try {
    const full = safeResolveWithin(FILES_ROOT, storageRelPath);
    if (!fs.existsSync(full)) return null;
    return fs.readFileSync(full);
  } catch {
    return null;
  }
}

function removeSourceBinary(storageRelPath: string | null): void {
  if (!storageRelPath) return;
  try {
    const full = safeResolveWithin(FILES_ROOT, storageRelPath);
    if (fs.existsSync(full)) fs.unlinkSync(full);
  } catch {
    // ignore cleanup error
  }
}

export function writeExportBinary(workspaceId: string, reportId: string, fileName: string, buffer: Buffer): string {
  const safeName = sanitizeFileName(fileName);
  const rel = path.join(workspaceId, reportId, safeName);
  const full = safeResolveWithin(EXPORTS_ROOT, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, buffer);
  return rel;
}

export function readExportBinary(storageRelPath: string): Buffer | null {
  try {
    const full = safeResolveWithin(EXPORTS_ROOT, storageRelPath);
    if (!fs.existsSync(full)) return null;
    return fs.readFileSync(full);
  } catch {
    return null;
  }
}

function removeExportBinary(storageRelPath: string): void {
  try {
    const full = safeResolveWithin(EXPORTS_ROOT, storageRelPath);
    if (fs.existsSync(full)) fs.unlinkSync(full);
  } catch {
    // ignore
  }
}

// =============================================================================
// Source Management, Immediate Deletion & Derived Data Purge
// =============================================================================

export function publicSource(s: StoredSource): SourceRecord {
  const { storageRelPath: _rel, deletedAt: _del, ...rest } = s;
  return rest;
}

export function listWorkspaceSources(workspaceId: string, userId: string): SourceRecord[] {
  requireWorkspaceMember(workspaceId, userId);
  return getDb()
    .sources.filter((s) => s.workspaceId === workspaceId && !s.deletedAt)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(publicSource);
}

export function getWorkspaceSource(workspaceId: string, sourceId: string, userId: string): StoredSource {
  requireWorkspaceMember(workspaceId, userId);
  const s = getDb().sources.find((item) => item.id === sourceId && item.workspaceId === workspaceId && !item.deletedAt);
  if (!s) throw new Error('Source not found.');
  return s;
}

export function createSourceAndQueueJob(params: {
  userId: string;
  workspaceId: string;
  title: string;
  fileName: string;
  sourceKind: SourceKind;
  mimeType: string;
  buffer?: Buffer;
  rawText?: string;
  collectionId?: string | null;
  tags?: string[];
  region?: string;
  documentDate?: string | null;
  sourceUrl?: string | null;
  existingSourceId?: string;
  changeNote?: string;
}): { source: SourceRecord; job: JobRecord; duplicateWarning: string | null } {
  const ws = requireWorkspaceEditor(params.workspaceId, params.userId);
  const db = getDb();
  const now = new Date().toISOString();

  const hash = params.buffer ? sha256Buffer(params.buffer) : sha256Text(params.rawText || params.title);
  const duplicate = !params.existingSourceId
    ? db.sources.find((s) => s.workspaceId === params.workspaceId && !s.deletedAt && s.sha256Hash === hash)
    : undefined;

  let storedSource: StoredSource;

  if (params.existingSourceId) {
    const found = db.sources.find(
      (s) => s.id === params.existingSourceId && s.workspaceId === params.workspaceId && !s.deletedAt
    );
    if (!found) throw new Error('Source to update was not found.');
    const nextVer = found.currentVersion + 1;
    const rel = params.buffer ? writeSourceBinary(params.workspaceId, found.id, nextVer, params.fileName, params.buffer) : null;
    found.currentVersion = nextVer;
    found.fileName = sanitizeFileName(params.fileName);
    found.fileSize = params.buffer ? params.buffer.length : Buffer.byteLength(params.rawText || '', 'utf8');
    found.sha256Hash = hash;
    found.storageRelPath = rel;
    found.hasBinaryFile = Boolean(rel);
    found.status = 'queued';
    found.progressPct = 10;
    found.errorMessage = null;
    found.updatedAt = now;
    found.versions.push({
      versionNumber: nextVer,
      fileName: found.fileName,
      fileSize: found.fileSize,
      sha256Hash: hash,
      changeNote: params.changeNote || 'Uploaded revised version',
      createdAt: now,
    });
    storedSource = found;
  } else {
    const sourceId = crypto.randomUUID();
    const rel = params.buffer ? writeSourceBinary(params.workspaceId, sourceId, 1, params.fileName, params.buffer) : null;
    const fileSize = params.buffer ? params.buffer.length : Buffer.byteLength(params.rawText || '', 'utf8');
    storedSource = {
      id: sourceId,
      workspaceId: params.workspaceId,
      collectionId: params.collectionId || null,
      uploadedBy: params.userId,
      title: params.title.trim() || params.fileName,
      fileName: sanitizeFileName(params.fileName),
      sourceKind: params.sourceKind,
      docCategory: classifyDocument(params.title, params.rawText || '', params.sourceKind),
      mimeType: params.mimeType,
      fileSize,
      sha256Hash: hash,
      region: params.region || ws.region || 'Global',
      documentDate: params.documentDate || null,
      tags: (params.tags || []).map((t) => t.trim()).filter(Boolean).slice(0, 12),
      currentVersion: 1,
      versions: [
        {
          versionNumber: 1,
          fileName: sanitizeFileName(params.fileName),
          fileSize,
          sha256Hash: hash,
          changeNote: 'Initial upload',
          createdAt: now,
        },
      ],
      status: 'queued',
      progressPct: 10,
      errorMessage: null,
      isSelected: true,
      approvalStatus: 'unverified',
      hasUncertainFields: false,
      uncertainNotes: [],
      pageCount: 0,
      chunkCount: 0,
      embeddingModel: null,
      embeddingVersion: null,
      embeddedChunkCount: 0,
      duplicateOf: duplicate ? duplicate.id : null,
      hasBinaryFile: Boolean(rel),
      sourceUrl: params.sourceUrl || null,
      storageRelPath: rel,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    db.sources.push(storedSource);
  }

  if (params.rawText && !params.buffer) {
    db.pages = db.pages.filter((p) => !(p.sourceId === storedSource.id && p.versionNumber === storedSource.currentVersion));
    const extracted = extractPlainTextPages(params.rawText);
    for (const ep of extracted) {
      db.pages.push({
        id: crypto.randomUUID(),
        sourceId: storedSource.id,
        workspaceId: storedSource.workspaceId,
        versionNumber: storedSource.currentVersion,
        ...ep,
        userCorrected: false,
      });
    }
  }

  const job: JobRecord = {
    id: crypto.randomUUID(),
    workspaceId: params.workspaceId,
    sourceId: storedSource.id,
    requestedByUserId: params.userId,
    jobType: params.existingSourceId ? 'reprocess' : params.sourceKind === 'audio' || params.sourceKind === 'video' ? 'transcribe' : 'ingest',
    status: 'queued',
    currentStep: 'queued',
    attempts: 0,
    maxAttempts: 3,
    cursorPage: 0,
    totalPages: 0,
    batchSize: 5,
    lastError: null,
    updatedAt: now,
  };
  db.jobs.push(job);
  ws.updatedAt = now;
  logAuditEvent({
    workspaceId: params.workspaceId,
    userId: params.userId,
    action: 'source_queued',
    resourceType: 'source',
    resourceId: storedSource.id,
    summary: `Queued ${params.sourceKind} source for extraction and indexing.`,
  });
  persistDb();

  scheduleJobRunner();

  return {
    source: publicSource(storedSource),
    job,
    duplicateWarning: duplicate ? `Matches existing source "${duplicate.title}" (identical SHA-256 hash).` : null,
  };
}

/**
 * Immediately disables retrieval and purges derived pages, chunks, vectors, jobs, and files.
 */
export function deleteSourceAndPurge(workspaceId: string, sourceId: string, userId: string): void {
  requireWorkspaceEditor(workspaceId, userId);
  const db = getDb();
  const s = db.sources.find((item) => item.id === sourceId && item.workspaceId === workspaceId && !item.deletedAt);
  if (!s) throw new Error('Source not found.');

  s.deletedAt = new Date().toISOString();
  s.status = 'deleted';
  s.isSelected = false;
  removeSourceBinary(s.storageRelPath);
  s.storageRelPath = null;
  s.hasBinaryFile = false;

  db.pages = db.pages.filter((p) => p.sourceId !== sourceId);
  db.chunks = db.chunks.filter((ch) => ch.sourceId !== sourceId);
  db.jobs = db.jobs.filter((j) => j.sourceId !== sourceId);
  for (const t of db.threads) {
    t.selectedSourceIds = t.selectedSourceIds.filter((id) => id !== sourceId);
  }
  for (const w of db.websites) {
    if (w.sourceId === sourceId) w.sourceId = null;
  }
  logAuditEvent({
    workspaceId,
    userId,
    action: 'source_deleted_purged',
    resourceType: 'source',
    resourceId: sourceId,
    summary: 'Source disabled and derived chunks/vectors purged immediately.',
  });
  persistDb();
}

export function queueReprocessJob(
  workspaceId: string,
  sourceId: string,
  userId: string,
  jobType: JobRecord['jobType'] = 'reprocess'
): JobRecord {
  requireWorkspaceEditor(workspaceId, userId);
  const db = getDb();
  const s = getWorkspaceSource(workspaceId, sourceId, userId);
  s.status = 'queued';
  s.progressPct = 15;
  s.errorMessage = null;
  s.updatedAt = new Date().toISOString();

  const job: JobRecord = {
    id: crypto.randomUUID(),
    workspaceId,
    sourceId,
    requestedByUserId: userId,
    jobType,
    status: 'queued',
    currentStep: 'queued',
    attempts: 0,
    maxAttempts: 3,
    cursorPage: 0,
    totalPages: s.pageCount,
    batchSize: 5,
    lastError: null,
    updatedAt: s.updatedAt,
  };
  db.jobs.push(job);
  persistDb();
  scheduleJobRunner();
  return job;
}

// =============================================================================
// Persistent Resumable Ingestion Job Worker (Bounded Batches + Retries)
// =============================================================================

export function scheduleJobRunner(): void {
  if (jobRunnerTimer) return;
  jobRunnerTimer = setTimeout(async () => {
    jobRunnerTimer = null;
    await runPendingJobs(3);
  }, 120);
}

export async function runPendingJobs(maxJobs = 3): Promise<number> {
  if (isProcessingJob) return 0;
  isProcessingJob = true;
  let processed = 0;

  try {
    const db = getDb();
    const pending = db.jobs
      .filter((j) => j.status === 'queued' || (j.status === 'failed' && j.attempts < j.maxAttempts))
      .slice(0, maxJobs);

    for (const job of pending) {
      await executeSingleJob(job);
      processed += 1;
    }

    if (db.jobs.some((j) => j.status === 'queued')) {
      scheduleJobRunner();
    }
  } finally {
    isProcessingJob = false;
  }
  return processed;
}

export async function executeSingleJob(job: JobRecord): Promise<void> {
  const db = getDb();
  const source = db.sources.find((s) => s.id === job.sourceId && !s.deletedAt);
  if (!source) {
    job.status = 'cancelled';
    job.currentStep = 'source_deleted';
    job.updatedAt = new Date().toISOString();
    persistDb();
    return;
  }

  job.status = 'running';
  job.attempts += 1;
  job.updatedAt = new Date().toISOString();
  source.status = 'extracting';
  source.progressPct = 25;
  persistDb();

  // Strictly resolve Gemini BYOK credential for the job/source/workspace owner (NO server fallback).
  const ownerWorkspace = db.workspaces.find((w) => w.id === job.workspaceId);
  const credentialOwnerId = job.requestedByUserId || source.uploadedBy || ownerWorkspace?.ownerId || null;
  const ownerModel = credentialOwnerId ? getOrCreateSettings(credentialOwnerId).selectedModel : DEFAULT_GEMINI_MODEL;

  let ownerCredential: ResolvedGeminiCredential | null = null;
  let byokUnavailableReason: string | null = null;
  try {
    ownerCredential = await resolveGeminiCredentialForUser(credentialOwnerId);
  } catch (err) {
    byokUnavailableReason =
      err instanceof ByokError
        ? err.message
        : 'Add your Gemini API key under Settings → AI Provider & API Keys to enable AI processing.';
  }

  try {
    // Reindexing requires a live per-owner Gemini key — fail honestly if missing.
    if (job.jobType === 'reindex_embeddings' && !ownerCredential) {
      job.status = 'failed';
      job.currentStep = 'byok_key_required';
      job.lastError = byokUnavailableReason || 'No Gemini API key configured for this user.';
      job.updatedAt = new Date().toISOString();
      source.status = 'ready';
      source.errorMessage = job.lastError;
      source.updatedAt = job.updatedAt;
      persistDb();
      return;
    }

    let extractedPages: ExtractedPage[] = [];
    const existingPages = db.pages.filter(
      (p) => p.sourceId === source.id && p.versionNumber === source.currentVersion
    );

    if (
      (job.jobType === 'reprocess' || job.jobType === 'reindex_embeddings') &&
      existingPages.length > 0 &&
      (job.jobType === 'reindex_embeddings' || existingPages.some((p) => p.userCorrected))
    ) {
      extractedPages = existingPages.map((p) => ({
        pageNumber: p.pageNumber,
        sheetName: p.sheetName,
        sectionPath: p.sectionPath,
        rawText: p.rawText,
        cleanedText: p.cleanedText,
        ocrUsed: p.ocrUsed,
        lowConfidence: p.lowConfidence,
        qualityScore: p.qualityScore,
        suppressedNoise: p.suppressedNoise,
        uncertainSpans: p.uncertainSpans,
        mediaStartSec: p.mediaStartSec,
        mediaEndSec: p.mediaEndSec,
        width: p.width,
        height: p.height,
        textBoxes: p.textBoxes,
      }));
    } else if (source.storageRelPath) {
      const buf = readSourceBinary(source.storageRelPath);
      if (!buf) throw new Error('Stored original file could not be read.');

      if (source.sourceKind === 'pdf' || source.sourceKind === 'scanned_pdf') {
        extractedPages = await extractPdfPages(buf);
        const lowQuality = extractedPages.every((p) => p.cleanedText.length < 40);
        if (lowQuality) {
          source.sourceKind = 'scanned_pdf';
          source.status = 'ocr_review';
          source.progressPct = 55;
          persistDb();
          extractedPages = extractedPages.map((p) => ({
            ...p,
            ocrUsed: true,
            lowConfidence: true,
            uncertainSpans: [
              ...p.uncertainSpans,
              {
                field: 'Low native text density',
                rawText: p.rawText.slice(0, 80) || '(No selectable text layer)',
                reason: ownerCredential
                  ? 'Scanned page detected. Review in Source Viewer or correct text manually.'
                  : byokUnavailableReason ||
                    'Scanned page has little selectable text. Add your Gemini API key under Settings → AI Provider & API Keys for Vision OCR, or enter corrected text manually.',
                pageNumber: p.pageNumber,
              },
            ],
          }));
        }
      } else if (source.sourceKind === 'docx') {
        extractedPages = await extractDocxPages(buf);
      } else if (source.sourceKind === 'spreadsheet') {
        extractedPages = await extractSpreadsheetPages(buf, source.fileName);
      } else if (source.sourceKind === 'image') {
        source.status = 'ocr_review';
        source.progressPct = 55;
        persistDb();
        if (ownerCredential) {
          const ocr = await extractTextWithVision(
            ownerCredential,
            buf.toString('base64'),
            source.mimeType,
            1,
            ownerModel
          );
          extractedPages = [
            {
              pageNumber: 1,
              sheetName: null,
              sectionPath: 'Image OCR',
              rawText: ocr.cleanedText,
              cleanedText: ocr.cleanedText,
              ocrUsed: true,
              lowConfidence: ocr.uncertainFields.length > 0,
              qualityScore: ocr.uncertainFields.length > 0 ? 0.65 : 0.92,
              suppressedNoise: ocr.suppressedNoise,
              uncertainSpans: ocr.uncertainFields.map((u) => ({ ...u, pageNumber: 1 })),
              mediaStartSec: null,
              mediaEndSec: null,
              width: null,
              height: null,
              textBoxes: [],
            },
          ];
          source.approvalStatus = ocr.approvalStatus;
        } else {
          extractedPages = [
            {
              pageNumber: 1,
              sheetName: null,
              sectionPath: 'Image OCR Pending',
              rawText: '',
              cleanedText: '',
              ocrUsed: false,
              lowConfidence: true,
              qualityScore: 0.1,
              suppressedNoise: [],
              uncertainSpans: [
                {
                  field: 'OCR unavailable (BYOK key required)',
                  rawText: source.fileName,
                  reason:
                    byokUnavailableReason ||
                    'Image uploaded safely, but no Gemini API key is configured for your account. Add your key in Settings → AI Provider & API Keys and reprocess, or enter text manually.',
                  pageNumber: 1,
                },
              ],
              mediaStartSec: null,
              mediaEndSec: null,
              width: null,
              height: null,
              textBoxes: [],
            },
          ];
        }
      } else if (source.sourceKind === 'audio' || source.sourceKind === 'video') {
        source.status = 'extracting';
        source.progressPct = 55;
        persistDb();
        if (ownerCredential && buf.length < 18 * 1024 * 1024) {
          const segments = await transcribeMediaWithGemini(
            ownerCredential,
            buf.toString('base64'),
            source.mimeType
          );
          extractedPages = segments.map((seg, i) => ({
            pageNumber: i + 1,
            sheetName: null,
            sectionPath: `Transcript ${formatSec(seg.startSec)}-${formatSec(seg.endSec)}`,
            rawText: seg.text,
            cleanedText: seg.text,
            ocrUsed: false,
            lowConfidence: seg.text.includes('[UNCLEAR]'),
            qualityScore: seg.text.includes('[UNCLEAR]') ? 0.65 : 0.9,
            suppressedNoise: [],
            uncertainSpans: seg.text.includes('[UNCLEAR]')
              ? [{ field: 'Unclear audio segment', rawText: seg.text.slice(0, 100), reason: 'Marked unclear during transcription.', pageNumber: i + 1 }]
              : [],
            mediaStartSec: seg.startSec,
            mediaEndSec: seg.endSec,
            width: null,
            height: null,
            textBoxes: [],
          }));
        } else {
          extractedPages = [
            {
              pageNumber: 1,
              sheetName: null,
              sectionPath: 'Media Transcript Pending',
              rawText: '',
              cleanedText: '',
              ocrUsed: false,
              lowConfidence: true,
              qualityScore: 0.2,
              suppressedNoise: [],
              uncertainSpans: [
                {
                  field: 'Transcription pending',
                  rawText: source.fileName,
                  reason: ownerCredential
                    ? 'Media exceeds inline transcription size limit; upload a shorter clip or paste a transcript.'
                    : byokUnavailableReason ||
                      'Add your Gemini API key under Settings → AI Provider & API Keys to transcribe audio/video with timestamps, or paste the transcript text.',
                  pageNumber: 1,
                },
              ],
              mediaStartSec: 0,
              mediaEndSec: 0,
              width: null,
              height: null,
              textBoxes: [],
            },
          ];
        }
      } else {
        extractedPages = extractPlainTextPages(buf.toString('utf8'));
      }
    } else if (existingPages.length > 0) {
      extractedPages = existingPages.map((p) => ({
        pageNumber: p.pageNumber,
        sheetName: p.sheetName,
        sectionPath: p.sectionPath,
        rawText: p.rawText,
        cleanedText: p.cleanedText,
        ocrUsed: p.ocrUsed,
        lowConfidence: p.lowConfidence,
        qualityScore: p.qualityScore,
        suppressedNoise: p.suppressedNoise,
        uncertainSpans: p.uncertainSpans,
        mediaStartSec: p.mediaStartSec,
        mediaEndSec: p.mediaEndSec,
        width: p.width,
        height: p.height,
        textBoxes: p.textBoxes,
      }));
    }

    db.pages = db.pages.filter(
      (p) => !(p.sourceId === source.id && p.versionNumber === source.currentVersion)
    );
    for (const ep of extractedPages) {
      db.pages.push({
        id: crypto.randomUUID(),
        sourceId: source.id,
        workspaceId: source.workspaceId,
        versionNumber: source.currentVersion,
        ...ep,
        userCorrected: existingPages.some((x) => x.pageNumber === ep.pageNumber && x.userCorrected),
      });
    }

    const fullText = extractedPages.map((p) => p.cleanedText).join('\n\n');
    source.docCategory = classifyDocument(source.title, fullText, source.sourceKind);
    if (source.approvalStatus === 'unverified') {
      source.approvalStatus = detectApprovalStatus(fullText);
    }
    const allUncertain = extractedPages.flatMap((p) => p.uncertainSpans);
    source.uncertainNotes = allUncertain;
    source.hasUncertainFields = allUncertain.length > 0;
    source.pageCount = extractedPages.length;

    // Semantic & heading-aware chunking + bounded embedding generation using owner's BYOK key
    source.status = 'embedding';
    source.progressPct = 75;
    job.currentStep = 'embedding';
    job.totalPages = extractedPages.length;
    persistDb();

    const drafts = buildSemanticChunks(extractedPages);

    // Reuse existing vectors for unchanged passages (same model/version & normalized text) to save customer API quota.
    const reusableVectors = new Map<string, number[]>();
    for (const oldCh of db.chunks) {
      if (
        oldCh.sourceId === source.id &&
        oldCh.embeddingModel === EMBEDDING_MODEL &&
        oldCh.embeddingVersion === EMBEDDING_VERSION &&
        Array.isArray(oldCh.embedding) &&
        oldCh.embedding.length === EMBEDDING_DIM
      ) {
        reusableVectors.set(sha256Text(oldCh.cleanedExcerpt), oldCh.embedding);
      }
    }

    db.chunks = db.chunks.filter((ch) => ch.sourceId !== source.id);

    const MAX_EMBED_CHUNKS_PER_SOURCE = 60;
    const EMBED_BATCH_SIZE = 3;
    const shortPrefix = source.id.slice(0, 8);
    let embeddedCount = 0;
    let embeddingError: string | null = null;

    const vectors: Array<number[] | null> = new Array(drafts.length).fill(null);

    // First fill cached/unchanged vectors locally (zero API cost)
    const pendingIndices: number[] = [];
    for (let i = 0; i < drafts.length; i++) {
      const cachedVec = reusableVectors.get(sha256Text(drafts[i].cleanedExcerpt));
      if (cachedVec) {
        vectors[i] = cachedVec;
        embeddedCount += 1;
      } else if (pendingIndices.length < MAX_EMBED_CHUNKS_PER_SOURCE) {
        pendingIndices.push(i);
      }
    }

    // Generate missing vectors in small concurrent batches using ONLY the owner's BYOK key
    if (ownerCredential && pendingIndices.length > 0) {
      for (let b = 0; b < pendingIndices.length; b += EMBED_BATCH_SIZE) {
        if (embeddingError) break;
        const batch = pendingIndices.slice(b, b + EMBED_BATCH_SIZE);
        const results = await Promise.all(
          batch.map((idx) => embedTextWithStatus(ownerCredential!, drafts[idx].cleanedExcerpt))
        );
        for (let j = 0; j < batch.length; j++) {
          const res = results[j];
          if (res.vector) {
            vectors[batch[j]] = res.vector;
            embeddedCount += 1;
          } else if (res.errorMessage && !embeddingError) {
            embeddingError = res.errorMessage;
          }
        }
      }
    }

    for (let i = 0; i < drafts.length; i++) {
      const d = drafts[i];
      const vec = vectors[i];
      db.chunks.push({
        id: crypto.randomUUID(),
        evidenceId: `EV-${shortPrefix}-v${source.currentVersion}-p${d.pageNumber}-${i + 1}`,
        sourceId: source.id,
        workspaceId: source.workspaceId,
        sourceTitle: source.title,
        sourceKind: source.sourceKind,
        docCategory: source.docCategory,
        region: source.region,
        documentDate: source.documentDate,
        versionNumber: source.currentVersion,
        pageNumber: d.pageNumber,
        chunkIndex: d.chunkIndex,
        sheetName: d.sheetName,
        sectionPath: d.sectionPath,
        sectionRef: d.sectionRef,
        rawExcerpt: d.rawExcerpt,
        cleanedExcerpt: d.cleanedExcerpt,
        startOffset: d.startOffset,
        endOffset: d.endOffset,
        bbox: d.bbox,
        mediaStartSec: d.mediaStartSec,
        mediaEndSec: d.mediaEndSec,
        hasException: d.hasException,
        hasNegation: d.hasNegation,
        approvalStatus: source.approvalStatus,
        embeddingModel: vec ? EMBEDDING_MODEL : null,
        embeddingVersion: vec ? EMBEDDING_VERSION : null,
        embedding: vec,
      });
    }

    source.chunkCount = drafts.length;
    source.embeddedChunkCount = embeddedCount;
    source.embeddingModel = embeddedCount > 0 ? EMBEDDING_MODEL : null;
    source.embeddingVersion = embeddedCount > 0 ? EMBEDDING_VERSION : null;

    if (job.jobType === 'reindex_embeddings' && embeddingError) {
      const partialNote =
        embeddedCount > 0
          ? `Indexed ${embeddedCount}/${drafts.length} chunks before error: ${embeddingError}`
          : embeddingError;
      job.status = 'failed';
      job.currentStep = embeddedCount > 0 ? 'embedding_partial_error' : 'embedding_failed';
      job.lastError = partialNote.slice(0, 300);
      job.updatedAt = new Date().toISOString();
      source.status = 'ready';
      source.progressPct = 100;
      source.errorMessage = job.lastError;
      source.updatedAt = job.updatedAt;
      persistDb();
      return;
    }

    // Mark READY after extraction & chunking; preserve honest note if embeddings were skipped due to BYOK
    source.status = 'ready';
    source.progressPct = 100;
    source.errorMessage = embeddingError
      ? embeddingError.slice(0, 300)
      : embeddedCount === 0 && !ownerCredential && byokUnavailableReason
      ? null
      : null;
    source.updatedAt = new Date().toISOString();
    job.status = 'completed';
    job.currentStep = embeddedCount > 0 ? 'ready_hybrid' : 'ready_keyword_only';
    job.cursorPage = extractedPages.length;
    job.lastError = embeddingError ? embeddingError.slice(0, 300) : null;
    job.updatedAt = source.updatedAt;
    persistDb();
  } catch (err) {
    const msg = formatGeminiError(err, ownerCredential?.apiKey);
    job.lastError = msg.slice(0, 300);
    job.status = job.attempts >= job.maxAttempts ? 'failed' : 'queued';
    job.currentStep = 'retry_wait';
    job.updatedAt = new Date().toISOString();
    source.status = job.status === 'failed' ? 'failed' : 'queued';
    source.errorMessage = job.lastError;
    source.updatedAt = job.updatedAt;
    persistDb();
  }
}

export function resolveExactQuoteBBox(
  sourceId: string,
  versionNumber: number,
  pageNumber: number,
  quote: string
): { bbox: { x: number; y: number; w: number; h: number } | null; precision: 'exact_box' | 'page_text' | 'approximate' } {
  const page = getDb().pages.find(
    (p) => p.sourceId === sourceId && p.versionNumber === versionNumber && p.pageNumber === pageNumber
  );
  if (!page) return { bbox: null, precision: 'approximate' };
  if (page.textBoxes.length > 0) {
    const bbox = locateQuoteBBox(quote, page.textBoxes);
    if (bbox) return { bbox, precision: 'exact_box' };
  }
  return { bbox: null, precision: page.ocrUsed ? 'approximate' : 'page_text' };
}

// =============================================================================
// Seed Fictional Multi-Occupation Sample Workspace (Manufacturing & Operations)
// =============================================================================

export async function seedSampleWorkspaceForUser(userId: string): Promise<WorkspaceRecord> {
  const existing = listUserWorkspaces(userId).find((w) => w.isSample);
  if (existing) return existing;

  const sampleWs = createWorkspace(userId, {
    name: 'Apex Line-4 Cooling Operations (Sample)',
    description:
      'Fictional manufacturing & engineering workspace demonstrating draft vs. approved procedure conflicts, scanned inspection notes with unclear readings, a CSV maintenance log, a shift handover transcript, and a reference web snapshot.',
    workspaceType: 'team',
    occupation: 'manufacturing',
    region: 'Global (EU / APAC)',
    department: 'Plant Engineering & Quality',
    referenceCode: 'OPS-L4-SAMPLE',
    retentionDays: 0,
    isSample: true,
  });

  const db = getDb();
  const now = new Date().toISOString();
  const colSops: CollectionRecord = {
    id: crypto.randomUUID(),
    workspaceId: sampleWs.id,
    name: 'SOPs & Safety Policies',
    description: 'Draft operating procedures and approved safety addenda (contains intentional conflicts).',
    createdAt: now,
  };
  const colLogs: CollectionRecord = {
    id: crypto.randomUUID(),
    workspaceId: sampleWs.id,
    name: 'Inspection Scans & Logs',
    description: 'Scanned field sheets, CSV logs, and shift audio transcripts.',
    createdAt: now,
  };
  const colSpecs: CollectionRecord = {
    id: crypto.randomUUID(),
    workspaceId: sampleWs.id,
    name: 'Equipment Specs & Standards',
    description: 'Datasheets and reference guidance notes.',
    createdAt: now,
  };
  db.collections.push(colSops, colLogs, colSpecs);
  persistDb();

  // 1. Draft SOP Rev 1 (unapproved, missing spare parts budget!)
  const draftSopPdf = await createSampleWorkspacePdf({
    header: 'APEX PLANT ENGINEERING — SOP-COOL-04 (REV 1 DRAFT)',
    watermark: 'DRAFT COPY',
    pages: [
      `STANDARD OPERATING PROCEDURE — LINE-4 CHILLER LOOP
DRAFT — FOR REVIEW ONLY (NOT RELEASED FOR PRODUCTION)

Document Date: 08 January 2025
Department: Line-4 Thermal Operations (Fictional Sample)

Section 1. Operating Parameters
Maintain primary coolant loop pressure between 2.8 bar and 4.5 bar during standard 8-hour production shifts. Target outlet temperature is +6 C. Do not bypass the differential flow sensor during start-up.

Section 2. Spare Parts Budget
Budget: ________ [OMITTED — to be decided after vendor quote]. No approved annual replacement budget is stated in this draft.`,
      `Section 3. Preventive Maintenance Interval
Filter cartridges and seal rings should be inspected and replaced every 90 days unless pressure drop exceeds 0.6 bar.

Section 4. Approval Block
Status: Pending Approval
Signature: ______________________`,
    ],
  });

  // 2. Approved Safety Addendum Rev 2 (CONTRADICTS Rev 1!)
  const addendumPdf = await createSampleWorkspacePdf({
    header: 'APEX PLANT ENGINEERING — SAFETY ADDENDUM REV 2 (APPROVED)',
    pages: [
      `SAFETY ADDENDUM REV 2 TO SOP-COOL-04
Document Date: 19 February 2025
Status: Approved

Section 1A. Revised Operating Limits
Superseding the draft Rev 1 dated 08 January 2025, maximum coolant loop pressure must NOT exceed 3.2 bar. Target outlet temperature is lowered to +4 C for continuous runs. Operating above 3.2 bar requires written sign-off from the Reliability Lead.

Section 3A. Updated Maintenance Interval
Contrary to Section 3 of the earlier draft, filter cartridges must be inspected and replaced every 30 days (not 90 days); provided that continuous high-load weeks require a weekly visual pressure check.

Section 5. Approval
Approved and signed by Plant Reliability Engineering on 19 February 2025.`,
    ],
  });

  // 3. Scanned Inspection Log Sheet (unclear OCR reading + conflicting notes)
  const scanPdf = await createSampleWorkspacePdf({
    header: 'FIELD INSPECTION SHEET — SCANNED COPY',
    watermark: 'SCAN COPY',
    pages: [
      `INSPECTION LOG IL-204
SCAN COPY
----
Date: 04 March 2025
Unit: Chiller Line-4B
Peak Return Temperature: 1_ C [? Scan smudged on second digit]

Section 1. Day-Shift Technician Remark
Observed condensation near Flange B2. Logged valve vibration at 4.1 mm/s and noted coolant pressure spiked briefly near 3.4 bar during morning ramp-up.

Section 2. Night-Shift Counter-Note
However, night-shift lead states vibration sensor was recalibrated at 22:00 UTC and normal reading dropped to 1.8 mm/s; no active leak was observed after bolt torque check.

Note: Verify original paper log before updating equipment failure rates.`,
    ],
  });

  // 4. Real CSV Maintenance Log
  const csvBuffer = Buffer.from(
    [
      'Date,Unit,CheckType,Reading,UnitMeasure,Technician,Status',
      '2025-01-15,Line-4A,LoopPressure,2.9,bar,M. Patel,OK',
      '2025-02-02,Line-4B,FilterDrop,0.55,bar,S. Lindqvist,Monitor',
      '2025-02-21,Line-4B,LoopPressure,3.1,bar,R. Chen,OK',
      '2025-03-04,Line-4B,Vibration,4.1,mm/s,A. Morales,CheckSensor',
      '2025-03-05,Line-4B,Vibration,1.8,mm/s,J. Okonkwo,Recalibrated',
    ].join('\n'),
    'utf8'
  );

  // 5. Equipment Technical Spec PDF
  const specPdf = await createSampleWorkspacePdf({
    header: 'THERMACORE SERIES-400 DATASHEET (ILLUSTRATIVE SAMPLE)',
    pages: [
      `EQUIPMENT DATASHEET — THERMACORE-400 PUMP SKID
Reference Specification (Fictional Sample)

Section 1. Rated Limits
Maximum allowable working pressure: 3.5 bar continuous (4.0 bar short burst, max 10 seconds). Recommended operating band: 2.4 bar to 3.2 bar. Ambient temperature range: +5 C to +42 C.

Section 2. Safety Interlocks
High-pressure cutout trips automatically at 3.6 bar. Do not disable automatic thermal cutout switches during production.

Note: This sample datasheet illustrates multi-document comparison workflows only and is not real engineering certification.`,
    ],
  });

  const s1 = await ingestBufferDirectly(sampleWs.id, userId, {
    title: 'SOP-COOL-04 Chiller Loop (Rev 1 Draft)',
    fileName: 'SOP_COOL_04_Rev1_Draft.pdf',
    sourceKind: 'pdf',
    mimeType: 'application/pdf',
    buffer: draftSopPdf,
    collectionId: colSops.id,
    tags: ['draft', 'sop', 'missing-budget'],
    documentDate: '2025-01-08',
  });
  const s2 = await ingestBufferDirectly(sampleWs.id, userId, {
    title: 'Safety Addendum Rev 2 (Approved)',
    fileName: 'Safety_Addendum_Rev2_Approved.pdf',
    sourceKind: 'pdf',
    mimeType: 'application/pdf',
    buffer: addendumPdf,
    collectionId: colSops.id,
    tags: ['approved', 'safety', 'contradiction'],
    documentDate: '2025-02-19',
  });
  const s3 = await ingestBufferDirectly(sampleWs.id, userId, {
    title: 'Scanned Inspection Log IL-204',
    fileName: 'Inspection_Log_IL204_Scan.pdf',
    sourceKind: 'scanned_pdf',
    mimeType: 'application/pdf',
    buffer: scanPdf,
    collectionId: colLogs.id,
    tags: ['scan', 'ocr-review', 'conflict'],
    documentDate: '2025-03-04',
  });
  await ingestBufferDirectly(sampleWs.id, userId, {
    title: 'Line-4 Maintenance Readings (CSV)',
    fileName: 'Line4_Maintenance_Log.csv',
    sourceKind: 'spreadsheet',
    mimeType: 'text/csv',
    buffer: csvBuffer,
    collectionId: colLogs.id,
    tags: ['csv', 'readings', 'maintenance'],
    documentDate: '2025-03-05',
  });
  await ingestBufferDirectly(sampleWs.id, userId, {
    title: 'ThermaCore-400 Equipment Datasheet',
    fileName: 'ThermaCore_400_Datasheet.pdf',
    sourceKind: 'pdf',
    mimeType: 'application/pdf',
    buffer: specPdf,
    collectionId: colSpecs.id,
    tags: ['spec', 'limits', 'safety'],
    documentDate: '2024-11-12',
  });

  // 6. Timestamped shift handover transcript
  await ingestTranscriptDirectly(sampleWs.id, userId, {
    title: 'Shift Handover Audio — Line-4B (Excerpt)',
    fileName: 'Shift_Handover_Line4B.txt',
    collectionId: colLogs.id,
    tags: ['transcript', 'handover', 'vibration'],
    documentDate: '2025-03-05',
    segments: [
      {
        startSec: 12,
        endSec: 42,
        text: 'This is the 22:00 UTC handover for Line-4B. The 3.4 bar spike reported this morning stayed below the 3.6 bar automatic pump cutout.',
      },
      {
        startSec: 43,
        endSec: 78,
        text: 'Night maintenance re-torqued Flange B2 and recalibrated the accelerometer, bringing vibration back down to 1.8 mm/s. Filter replacement is scheduled under the new 30-day cycle.',
      },
      {
        startSec: 79,
        endSec: 112,
        text: 'Reminder: we still do not have an approved spare parts budget line for Q3 seal kits.',
      },
    ],
  });

  // 7. Sample Web Snapshot showing diff & approval
  const webId = crypto.randomUUID();
  const webText =
    'Cooling System Maintenance Bulletin (Illustrative Sample): Plants operating closed-loop chillers under variable ambient loads should enforce 30-day cartridge checks, document sensor recalibration timestamps in UTC, and flag draft SOP revisions until signed off by Reliability Engineering.';
  db.websites.push({
    id: webId,
    workspaceId: sampleWs.id,
    sourceId: null,
    url: 'https://example.org/cooling-maintenance-bulletin',
    isSitemap: false,
    title: 'Illustrative Cooling Maintenance Bulletin',
    refreshIntervalHours: 168,
    approved: true,
    lastFetchedAt: now,
    lastStatus: 'approved (sample snapshot)',
    createdAt: now,
    snapshots: [
      {
        id: crypto.randomUUID(),
        websiteSourceId: webId,
        snapshotNumber: 1,
        contentHash: sha256Text('Initial bulletin v1'),
        cleanedText:
          'Cooling System Maintenance Bulletin (v1): Standard quarterly checks apply to closed-loop chillers under steady loads.',
        diffSummary: 'Initial baseline snapshot.',
        approved: false,
        fetchedAt: '2025-01-20T09:00:00.000Z',
      },
      {
        id: crypto.randomUUID(),
        websiteSourceId: webId,
        snapshotNumber: 2,
        contentHash: sha256Text(webText),
        cleanedText: webText,
        diffSummary: 'Shortened guidance to 30-day cartridge checks and UTC recalibration logging.',
        approved: true,
        fetchedAt: now,
      },
    ],
  });

  // Starter saved prompt & thread
  db.savedPrompts.push({
    id: crypto.randomUUID(),
    workspaceId: sampleWs.id,
    userId,
    title: 'Check SOP Conflicts Before Shift',
    prompt: 'Compare the draft SOP Rev 1 against the approved Safety Addendum Rev 2 and list every changed limit, unit, and interval.',
    occupation: 'manufacturing',
    sharedWithWorkspace: true,
    createdAt: now,
  });

  db.threads.push({
    id: crypto.randomUUID(),
    workspaceId: sampleWs.id,
    userId,
    title: 'Rev 1 Draft vs. Safety Addendum',
    selectedSourceIds: [s1.id, s2.id, s3.id],
    scopeMode: 'selected_sources',
    createdAt: now,
    updatedAt: now,
  });

  persistDb();
  return { ...sampleWs, sourceCount: 6, memberCount: 1 };
}

async function ingestBufferDirectly(
  workspaceId: string,
  userId: string,
  params: {
    title: string;
    fileName: string;
    sourceKind: SourceKind;
    mimeType: string;
    buffer: Buffer;
    collectionId: string;
    tags: string[];
    documentDate: string;
  }
): Promise<SourceRecord> {
  const created = createSourceAndQueueJob({
    userId,
    workspaceId,
    title: params.title,
    fileName: params.fileName,
    sourceKind: params.sourceKind,
    mimeType: params.mimeType,
    buffer: params.buffer,
    collectionId: params.collectionId,
    tags: params.tags,
    documentDate: params.documentDate,
  });
  const db = getDb();
  const job = db.jobs.find((j) => j.id === created.job.id);
  if (job) {
    await executeSingleJob(job);
  }
  return publicSource(db.sources.find((s) => s.id === created.source.id)!);
}

async function ingestTranscriptDirectly(
  workspaceId: string,
  userId: string,
  params: {
    title: string;
    fileName: string;
    collectionId: string;
    tags: string[];
    documentDate: string;
    segments: Array<{ startSec: number; endSec: number; text: string }>;
  }
): Promise<SourceRecord> {
  const db = getDb();
  const sourceId = crypto.randomUUID();
  const now = new Date().toISOString();
  const fullText = params.segments.map((s) => s.text).join('\n');
  const s: StoredSource = {
    id: sourceId,
    workspaceId,
    collectionId: params.collectionId,
    uploadedBy: userId,
    title: params.title,
    fileName: params.fileName,
    sourceKind: 'audio',
    docCategory: 'media_transcript',
    mimeType: 'audio/mpeg',
    fileSize: Buffer.byteLength(fullText, 'utf8'),
    sha256Hash: sha256Text(fullText),
    region: 'Global (EU / APAC)',
    documentDate: params.documentDate,
    tags: params.tags,
    currentVersion: 1,
    versions: [
      {
        versionNumber: 1,
        fileName: params.fileName,
        fileSize: Buffer.byteLength(fullText, 'utf8'),
        sha256Hash: sha256Text(fullText),
        changeNote: 'Timestamped sample transcript',
        createdAt: now,
      },
    ],
    status: 'ready',
    progressPct: 100,
    errorMessage: null,
    isSelected: true,
    approvalStatus: 'unverified',
    hasUncertainFields: false,
    uncertainNotes: [],
    pageCount: params.segments.length,
    chunkCount: params.segments.length,
    embeddingModel: null,
    embeddingVersion: null,
    embeddedChunkCount: 0,
    duplicateOf: null,
    hasBinaryFile: false,
    storageRelPath: null,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  db.sources.push(s);

  params.segments.forEach((seg, idx) => {
    const ref = `Transcript ${formatSec(seg.startSec)}–${formatSec(seg.endSec)}`;
    db.pages.push({
      id: crypto.randomUUID(),
      sourceId,
      workspaceId,
      versionNumber: 1,
      pageNumber: idx + 1,
      sheetName: null,
      sectionPath: ref,
      rawText: seg.text,
      cleanedText: seg.text,
      ocrUsed: false,
      lowConfidence: false,
      qualityScore: 0.94,
      suppressedNoise: [],
      uncertainSpans: [],
      mediaStartSec: seg.startSec,
      mediaEndSec: seg.endSec,
      width: null,
      height: null,
      textBoxes: [],
      userCorrected: false,
    });

    db.chunks.push({
      id: crypto.randomUUID(),
      evidenceId: `EV-${sourceId.slice(0, 8)}-v1-p${idx + 1}-${idx + 1}`,
      sourceId,
      workspaceId,
      sourceTitle: s.title,
      sourceKind: 'audio',
      docCategory: 'media_transcript',
      region: 'Global (EU / APAC)',
      documentDate: params.documentDate,
      versionNumber: 1,
      pageNumber: idx + 1,
      chunkIndex: idx,
      sheetName: null,
      sectionPath: ref,
      sectionRef: ref,
      rawExcerpt: seg.text,
      cleanedExcerpt: seg.text,
      startOffset: 0,
      endOffset: seg.text.length,
      bbox: null,
      mediaStartSec: seg.startSec,
      mediaEndSec: seg.endSec,
      hasException: false,
      hasNegation: /\b(not|no|never|did not|do not)\b/i.test(seg.text),
      approvalStatus: 'unverified',
      embeddingModel: null,
      embeddingVersion: null,
      embedding: null,
    });
  });
  persistDb();
  return publicSource(s);
}

function formatSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
