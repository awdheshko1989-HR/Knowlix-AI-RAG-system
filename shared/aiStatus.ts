import type { ByokCredentialStatus, DashboardSummary } from './types.ts';

export type AiEngineStatusKey =
  | 'indexing_in_progress'
  | 'ai_provider_error'
  | 'hybrid_search_active'
  | 'semantic_search_active'
  | 'gemini_connected'
  | 'keyword_search_only'
  | 'ai_provider_not_connected';

export interface AiEngineStatusInfo {
  key: AiEngineStatusKey;
  label: string;
  secondaryLabel: string | null;
  detail: string;
  tone: 'ok' | 'warn' | 'error' | 'neutral';
  searchMode: 'hybrid' | 'semantic' | 'keyword' | 'none';
  embeddingPct: number;
}

/**
 * Derive an honest, backend-verified AI engine and search status label.
 * Never returns a green/connected state unless BYOK or vector state actually backs it.
 */
export function deriveAiEngineStatus(
  byokStatus: ByokCredentialStatus | null | undefined,
  summary: Pick<
    DashboardSummary,
    'activeJobs' | 'processingSources' | 'totalChunks' | 'embeddedChunks' | 'readySources'
  > | null | undefined
): AiEngineStatusInfo {
  const totalChunks = summary?.totalChunks ?? 0;
  const embeddedChunks = summary?.embeddedChunks ?? 0;
  const activeJobs = summary?.activeJobs ?? 0;
  const processingSources = summary?.processingSources ?? 0;
  const embeddingPct =
    totalChunks > 0 ? Math.min(100, Math.round((embeddedChunks / totalChunks) * 100)) : 0;

  const isIndexing = activeJobs > 0 || processingSources > 0;
  const keyStatus = byokStatus?.status ?? 'not_configured';
  const hasKeyError =
    keyStatus === 'invalid_key' ||
    keyStatus === 'expired_key' ||
    keyStatus === 'quota_exceeded' ||
    keyStatus === 'error';
  const isGeminiConnected = keyStatus === 'connected';
  const isKeyUntested = keyStatus === 'untested';
  const hasVectors = totalChunks > 0 && embeddedChunks > 0;
  const allVectorsReady = totalChunks > 0 && embeddedChunks >= totalChunks;

  if (isIndexing) {
    return {
      key: 'indexing_in_progress',
      label: 'Indexing in Progress',
      secondaryLabel: isGeminiConnected ? 'Gemini Connected' : hasVectors ? 'Hybrid Search Active' : 'Keyword Search Only',
      detail: `${activeJobs || processingSources} active indexing job${(activeJobs || processingSources) === 1 ? '' : 's'} running (${embeddingPct}% vectors ready).`,
      tone: 'warn',
      searchMode: hasVectors ? 'hybrid' : 'keyword',
      embeddingPct,
    };
  }

  if (hasKeyError) {
    return {
      key: 'ai_provider_error',
      label: 'AI Provider Error',
      secondaryLabel: hasVectors ? 'Semantic Search Active' : 'Keyword Search Only',
      detail:
        byokStatus?.lastErrorMessage ||
        'Your Gemini API key failed verification. Check Settings → AI Provider & API Keys.',
      tone: 'error',
      searchMode: hasVectors ? 'semantic' : 'keyword',
      embeddingPct,
    };
  }

  if (isGeminiConnected && hasVectors) {
    return {
      key: 'hybrid_search_active',
      label: 'Hybrid Search Active',
      secondaryLabel: 'Gemini Connected',
      detail: allVectorsReady
        ? `Gemini Connected · ${embeddedChunks}/${totalChunks} semantic vectors (100%) + BM25 active.`
        : `Gemini Connected · ${embeddedChunks}/${totalChunks} semantic vectors (${embeddingPct}%) + BM25 active.`,
      tone: allVectorsReady ? 'ok' : 'warn',
      searchMode: 'hybrid',
      embeddingPct,
    };
  }

  if (isGeminiConnected && !hasVectors) {
    return {
      key: 'gemini_connected',
      label: 'Gemini Connected',
      secondaryLabel: 'Keyword Search Only',
      detail:
        totalChunks > 0
          ? `Gemini key verified, but 0/${totalChunks} semantic vectors exist yet. Run Generate Vectors in Knowledge Base.`
          : 'Gemini key verified. Upload sources to begin indexing.',
      tone: totalChunks > 0 ? 'warn' : 'ok',
      searchMode: 'keyword',
      embeddingPct,
    };
  }

  if (hasVectors) {
    return {
      key: 'semantic_search_active',
      label: 'Semantic Search Active',
      secondaryLabel: 'AI Provider Not Connected',
      detail: `${embeddedChunks}/${totalChunks} stored vectors available, but connect your Gemini key for live AI chat and new query embeddings.`,
      tone: 'warn',
      searchMode: 'semantic',
      embeddingPct,
    };
  }

  if (totalChunks > 0) {
    return {
      key: 'keyword_search_only',
      label: 'Keyword Search Only',
      secondaryLabel: isKeyUntested ? 'Key Saved (Untested)' : 'AI Provider Not Connected',
      detail: isKeyUntested
        ? 'Your Gemini key is saved but not yet tested. Run Test Connection, then Generate Vectors.'
        : 'BM25 local keyword search works right now. Connect your Gemini key for AI chat and semantic vectors.',
      tone: 'neutral',
      searchMode: 'keyword',
      embeddingPct,
    };
  }

  return {
    key: 'ai_provider_not_connected',
    label: 'AI Provider Not Connected',
    secondaryLabel: isKeyUntested ? 'Key Saved (Untested)' : null,
    detail: isKeyUntested
      ? 'Your Gemini key is saved. Run Test Connection in Settings to verify it.'
      : 'Connect your own Google Gemini API key under Settings → AI Provider & API Keys.',
    tone: 'neutral',
    searchMode: 'none',
    embeddingPct,
  };
}
