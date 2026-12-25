export type LanguageCode = 'en' | 'hi' | 'hinglish';

export type ThemeMode = 'light' | 'dark' | 'system';

export type WorkspaceType = 'personal' | 'team' | 'organization';

export type WorkspaceRole = 'owner' | 'admin' | 'editor' | 'viewer';

export type OccupationDomain =
  | 'general'
  | 'manufacturing'
  | 'engineering'
  | 'healthcare_admin'
  | 'education'
  | 'research'
  | 'finance'
  | 'hr'
  | 'sales'
  | 'customer_support'
  | 'construction'
  | 'operations';

export type SourceKind =
  | 'pdf'
  | 'scanned_pdf'
  | 'docx'
  | 'txt'
  | 'md'
  | 'spreadsheet'
  | 'image'
  | 'text'
  | 'web'
  | 'audio'
  | 'video';

export type DocCategory =
  | 'sop_procedure'
  | 'technical_spec'
  | 'policy_standard'
  | 'contract_agreement'
  | 'report_analysis'
  | 'spreadsheet_data'
  | 'correspondence'
  | 'reference_note'
  | 'web_page'
  | 'media_transcript';

export type SourceStatus =
  | 'queued'
  | 'extracting'
  | 'ocr_review'
  | 'embedding'
  | 'ready'
  | 'failed'
  | 'deleted';

export type TemplateCategory =
  | 'summary'
  | 'comparison'
  | 'actions'
  | 'risk'
  | 'onboarding'
  | 'report'
  | 'custom';

export type ApprovalStatus = 'verified' | 'draft' | 'unverified';

export interface UserPublic {
  id: string;
  email: string;
  fullName: string;
  occupation: OccupationDomain;
  organization: string;
  preferredLanguage: LanguageCode;
  emailConfirmed: boolean;
  createdAt: string;
}

export interface PrivacyPreferences {
  analyticsEnabled: boolean;
  crashDiagnosticsEnabled: boolean;
  acknowledgedTermsAt: string | null;
}

export interface UserSettings {
  userId: string;
  selectedModel: string;
  preferredLanguage: LanguageCode;
  citationStyle: 'inline-compact' | 'footnote';
  theme: ThemeMode;
  locale: string; // BCP-47, e.g. 'en-GB', 'en-US', 'en-IN'
  timezone: string; // IANA, e.g. 'UTC', 'Asia/Kolkata'
  currency: string; // ISO-4217, e.g. 'USD', 'EUR', 'INR'
  unitSystem: 'metric' | 'imperial';
  dateFormat: 'iso' | 'locale';
  privacy: PrivacyPreferences;
}

export interface WorkspaceMemberRecord {
  workspaceId: string;
  userId: string;
  email: string;
  fullName: string;
  role: WorkspaceRole;
  addedAt: string;
}

export interface WorkspaceRecord {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  workspaceType: WorkspaceType;
  occupation: OccupationDomain;
  region: string;
  department: string;
  referenceCode: string;
  retentionDays: number; // 0 = retain until manually deleted
  isSample: boolean;
  createdAt: string;
  updatedAt: string;
  memberRole: WorkspaceRole;
  sourceCount?: number;
  memberCount?: number;
}

export interface CollectionRecord {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  createdAt: string;
}

export interface TextBox {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface UncertainNote {
  field: string;
  rawText: string;
  reason: string;
  pageNumber: number;
}

export interface SourceVersion {
  versionNumber: number;
  fileName: string;
  fileSize: number;
  sha256Hash: string;
  changeNote: string;
  createdAt: string;
}

export interface SourceRecord {
  id: string;
  workspaceId: string;
  collectionId: string | null;
  uploadedBy: string;
  title: string;
  fileName: string;
  sourceKind: SourceKind;
  docCategory: DocCategory;
  mimeType: string;
  fileSize: number;
  sha256Hash: string;
  region: string;
  documentDate: string | null;
  tags: string[];
  currentVersion: number;
  versions: SourceVersion[];
  status: SourceStatus;
  progressPct: number;
  errorMessage: string | null;
  isSelected: boolean;
  approvalStatus: ApprovalStatus;
  hasUncertainFields: boolean;
  uncertainNotes: UncertainNote[];
  pageCount: number;
  chunkCount: number;
  embeddingModel: string | null;
  embeddingVersion: string | null;
  embeddedChunkCount: number;
  duplicateOf: string | null;
  hasBinaryFile: boolean;
  sourceUrl?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SourcePageRecord {
  id: string;
  sourceId: string;
  workspaceId: string;
  versionNumber: number;
  pageNumber: number;
  sheetName: string | null;
  sectionPath: string;
  rawText: string;
  cleanedText: string;
  ocrUsed: boolean;
  lowConfidence: boolean;
  qualityScore: number;
  suppressedNoise: string[];
  uncertainSpans: UncertainNote[];
  mediaStartSec: number | null;
  mediaEndSec: number | null;
  width: number | null;
  height: number | null;
  textBoxes: TextBox[];
  userCorrected: boolean;
}

export interface BBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CitationItem {
  index: number;
  evidenceId: string;
  sourceId: string;
  sourceTitle: string;
  sourceKind: SourceKind;
  docCategory: DocCategory;
  versionNumber: number;
  pageNumber: number;
  sectionRef: string;
  sheetName?: string | null;
  quote: string;
  claimText: string;
  verified: boolean;
  precision: 'exact_box' | 'page_text' | 'approximate' | 'timestamp' | 'web_snapshot';
  bbox: BBox | null;
  startOffset: number;
  endOffset: number;
  mediaStartSec: number | null;
  mediaEndSec: number | null;
  snapshotId?: string | null;
  sourceUrl?: string | null;
  note?: string;
}

export interface ChatThread {
  id: string;
  workspaceId: string;
  userId: string;
  title: string;
  selectedSourceIds: string[];
  scopeMode: 'whole_workspace' | 'selected_sources';
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
}

export interface ChatMessage {
  id: string;
  threadId: string;
  workspaceId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  mode: 'gemini' | 'local_search';
  language: LanguageCode;
  modelUsed: string | null;
  citations: CitationItem[];
  verificationNotes: string[];
  suggestedQuestions: string[];
  contraryEvidenceCount: number;
  weakEvidence: boolean;
  aiGeneratedLabel: boolean;
  createdAt: string;
}

export interface SavedAnswer {
  id: string;
  workspaceId: string;
  userId: string;
  messageId: string | null;
  title: string;
  question: string;
  answer: string;
  citations: CitationItem[];
  notes: string;
  sharedWithWorkspace: boolean;
  createdAt: string;
}

export interface SavedPrompt {
  id: string;
  workspaceId: string;
  userId: string;
  title: string;
  prompt: string;
  occupation: OccupationDomain;
  sharedWithWorkspace: boolean;
  createdAt: string;
}

export interface WebsiteSnapshot {
  id: string;
  websiteSourceId: string;
  snapshotNumber: number;
  contentHash: string;
  cleanedText: string;
  diffSummary: string;
  approved: boolean;
  fetchedAt: string;
}

export interface WebsiteSource {
  id: string;
  workspaceId: string;
  sourceId: string | null;
  url: string;
  isSitemap: boolean;
  title: string;
  refreshIntervalHours: number;
  approved: boolean;
  lastFetchedAt: string | null;
  lastStatus: string;
  snapshots: WebsiteSnapshot[];
  createdAt: string;
}

export interface WorkspaceTemplate {
  id: string;
  userId: string | null;
  title: string;
  category: TemplateCategory;
  occupations: OccupationDomain[];
  description: string;
  promptTemplate: string;
  isSystem: boolean;
}

export interface ReportRecord {
  id: string;
  workspaceId: string;
  userId: string;
  title: string;
  reportType: string;
  format: 'pdf' | 'docx' | 'md';
  fileName: string;
  downloadToken?: string;
  citationCount: number;
  aiGenerated: boolean;
  createdAt: string;
}

export interface JobRecord {
  id: string;
  workspaceId: string;
  sourceId: string;
  requestedByUserId?: string | null;
  jobType: 'ingest' | 'reprocess' | 'reindex_embeddings' | 'web_refresh' | 'transcribe';
  status: 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
  currentStep: string;
  attempts: number;
  maxAttempts: number;
  cursorPage: number;
  totalPages: number;
  batchSize: number;
  lastError: string | null;
  updatedAt: string;
}

export interface AuditEventRecord {
  id: string;
  workspaceId: string | null;
  userId: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  summary: string;
  createdAt: string;
}

export interface IntegrationItem {
  id: string;
  name: string;
  category: 'ai' | 'database' | 'ingestion' | 'exports';
  status: 'connected' | 'not_configured' | 'available';
  description: string;
  detail: string;
  configurationHint: string;
}

export interface DashboardSummary {
  totalSources: number;
  readySources: number;
  processingSources: number;
  flaggedSources: number;
  totalChunks: number;
  embeddedChunks: number;
  totalThreads: number;
  savedAnswers: number;
  reportsGenerated: number;
  activeJobs: number;
  recentThreads: ChatThread[];
  recentSources: SourceRecord[];
}

export type AiProviderId = 'gemini';

export type ByokConnectionStatus =
  | 'not_configured'
  | 'connected'
  | 'untested'
  | 'invalid_key'
  | 'expired_key'
  | 'quota_exceeded'
  | 'error';

export type ByokStorageMode = 'supabase_encrypted' | 'memory_ephemeral' | 'unavailable';

export type ByokErrorCode =
  | 'BYOK_KEY_REQUIRED'
  | 'BYOK_ENCRYPTION_KEY_MISSING'
  | 'BYOK_KEY_INVALID'
  | 'BYOK_KEY_EXPIRED'
  | 'BYOK_QUOTA_EXCEEDED'
  | 'BYOK_MODEL_UNAVAILABLE'
  | 'BYOK_STORAGE_UNAVAILABLE';

export interface ByokCredentialStatus {
  provider: AiProviderId;
  configured: boolean;
  status: ByokConnectionStatus;
  maskedKey: string | null;
  selectedModel: string;
  storageMode: ByokStorageMode;
  encryptionReady: boolean;
  demoModeEnabled: boolean;
  keyVersion: number;
  lastTestedAt: string | null;
  lastErrorCode: ByokErrorCode | null;
  lastErrorMessage: string | null;
  updatedAt: string | null;
}

export interface SystemCapabilities {
  productName: 'Knowlix AI';
  storageMode: 'supabase' | 'local';
  supabaseConfigured: boolean;
  geminiConfigured: boolean;
  byokRequired: boolean;
  byokEncryptionReady: boolean;
  byokCredentialStorage: ByokStorageMode;
  demoModeEnabled: boolean;
  defaultModel: string;
  embeddingModel: string;
  embeddingVersion: string;
  authMode: 'supabase' | 'local';
  maxUploadBytes: number;
  supportedExtensions: string[];
  unsupportedNotice: string;
  operatorContact: string;
}

export interface ModelInfo {
  id: string;
  label: string;
  tier: 'standard' | 'light' | 'paid';
  description: string;
  recommended?: boolean;
}

export interface SourceComparePair {
  status: 'same' | 'modified' | 'only_a' | 'only_b';
  similarity: number;
  textA: string;
  textB: string;
  pageA: number | null;
  pageB: number | null;
  numericTokensA: string[];
  numericTokensB: string[];
}

export interface SourceCompareResult {
  mode: 'gemini_semantic' | 'local_diff';
  modelUsed: string | null;
  sourceA: { id: string; title: string; versionNumber: number; docCategory: DocCategory; pageCount: number };
  sourceB: { id: string; title: string; versionNumber: number; docCategory: DocCategory; pageCount: number };
  similarityPct: number;
  stats: {
    sameCount: number;
    modifiedCount: number;
    onlyACount: number;
    onlyBCount: number;
  };
  sharedTerms: string[];
  numericChanges: Array<{ context: string; valueA: string | null; valueB: string | null }>;
  pairs: SourceComparePair[];
  aiAnalysis: {
    summary: string;
    keyDifferences: string[];
    contradictions: string[];
    agreements: string[];
  } | null;
  note: string | null;
}

