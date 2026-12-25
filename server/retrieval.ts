import type { ApprovalStatus, DocCategory, SourceKind } from '../shared/types.ts';

export interface IndexedChunk {
  id: string;
  evidenceId: string;
  sourceId: string;
  workspaceId: string;
  sourceTitle: string;
  sourceKind: SourceKind;
  docCategory: DocCategory;
  region: string;
  documentDate: string | null;
  versionNumber: number;
  pageNumber: number;
  chunkIndex: number;
  sheetName: string | null;
  sectionPath: string;
  sectionRef: string;
  rawExcerpt: string;
  cleanedExcerpt: string;
  startOffset: number;
  endOffset: number;
  bbox: { x: number; y: number; w: number; h: number } | null;
  mediaStartSec: number | null;
  mediaEndSec: number | null;
  hasException: boolean;
  hasNegation: boolean;
  approvalStatus: ApprovalStatus;
  embeddingModel: string | null;
  embeddingVersion: string | null;
  embedding: number[] | null;
}

export interface RetrievalFilter {
  workspaceId: string;
  selectedSourceIds?: string[];
  region?: string;
  docCategory?: DocCategory;
  dateFrom?: string;
  dateTo?: string;
  topK?: number;
  includeAdjacent?: boolean;
}

export interface ScoredChunk {
  chunk: IndexedChunk;
  semanticScore: number;
  keywordScore: number;
  rrfScore: number;
  combinedScore: number;
  isContraryCandidate: boolean;
  isAdjacentContext: boolean;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'are', 'was', 'were', 'what', 'when',
  'where', 'which', 'who', 'why', 'how', 'does', 'did', 'can', 'could', 'would', 'should',
  'about', 'into', 'over', 'under', 'have', 'has', 'had', 'will', 'shall', 'may', 'been',
  'being', 'there', 'their', 'they', 'them', 'your', 'our', 'kya', 'hai', 'aur', 'mein',
  'ke', 'ka', 'ki', 'ko', 'se', 'par', 'bhi', 'tha', 'thi', 'hain', 'is', 'in', 'of', 'to', 'a', 'an',
]);

const CONTRARY_TERMS = [
  'however',
  'contrary',
  'notwithstanding',
  'supersedes',
  'superseded',
  'replaces',
  'replaced',
  'revised',
  'amended',
  'override',
  'overrides',
  'deprecated',
  'disputed',
  'contradicts',
  'conflict',
  'inconsistent',
  'pending approval',
  'exception',
  'addendum',
];

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097F\s₹€£$%°.-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function extractCodes(text: string): string[] {
  const matches = text.match(/\b[A-Za-z]{1,6}[-_/]?\d{1,5}[A-Za-z]?\b/g) || [];
  return Array.from(new Set(matches.map((m) => m.toLowerCase())));
}

export function cosineSimilarity(a: number[] | null, b: number[] | null): number {
  if (!a || !b || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return Math.max(0, dot / (Math.sqrt(normA) * Math.sqrt(normB)));
}

/**
 * Resolve follow-up pronouns ("it", "that", "those", "iska", "uska") strictly inside the same workspace thread.
 */
export function resolveFollowUpQuery(
  currentQuestion: string,
  history: Array<{ role: 'user' | 'assistant'; content: string }>
): string {
  const trimmed = currentQuestion.trim();
  const isFollowUp =
    /\b(it|its|that|this|those|these|they|them|above|previous|same|aur|uska|uski|usme|yeh|woh|what about|and what)\b/i.test(
      trimmed
    );
  if (!isFollowUp || history.length === 0) return trimmed;
  const lastUser = [...history].reverse().find((h) => h.role === 'user');
  if (!lastUser) return trimmed;
  return `${trimmed} ${lastUser.content.slice(0, 180)}`;
}

export function isBroadSummaryQuery(question: string): boolean {
  return /\b(summari[sz]e|overview|all documents|everything|timeline|chronology|full review|compare|comparison|difference|differences|contradictions|conflicts|action items|brief me|key takeaways)\b/i.test(
    question
  );
}

/**
 * Hybrid RAG retrieval v2:
 * 1) Strict tenant & scope pre-filtering BEFORE scoring (workspace, selected sources, category, region, dates)
 * 2) Real BM25 term-frequency saturation & document-length normalization + exact phrase & identifier code boost
 * 3) Semantic cosine similarity (gemini-embedding-2, 768d)
 * 4) Reciprocal Rank Fusion (RRF, k=60) + source-diversity rerank for comparison/overview queries
 * 5) Bidirectional adjacent-chunk context expansion (prev & next chunk in same source version)
 * 6) Honest weak-evidence & confidence reporting (never fakes certainty when matches are poor)
 */
export function retrieveHybridEvidence(params: {
  chunks: IndexedChunk[];
  query: string;
  queryEmbedding: number[] | null;
  filter: RetrievalFilter;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
}): {
  results: ScoredChunk[];
  zeroKeywordMatches: boolean;
  weakEvidence: boolean;
  confidenceLevel: 'high' | 'moderate' | 'low';
  contraryCount: number;
  broadCoverage: boolean;
  rankingMethod: string;
} {
  const topK = Math.min(Math.max(params.filter.topK ?? 12, 4), 24);
  const resolvedQuery = resolveFollowUpQuery(params.query, params.history);
  const queryTokens = tokenize(resolvedQuery);
  const uniqueQueryTokens = Array.from(new Set(queryTokens));
  const queryCodes = extractCodes(params.query);
  const normalizedPhrase =
    queryTokens.length >= 2 ? queryTokens.slice(0, 5).join(' ') : '';
  const broad = isBroadSummaryQuery(params.query);

  // 1. Strict tenant & scope pre-filtering BEFORE scoring
  const allowedSet =
    params.filter.selectedSourceIds && params.filter.selectedSourceIds.length > 0
      ? new Set(params.filter.selectedSourceIds)
      : null;

  const filtered = params.chunks.filter((c) => {
    if (c.workspaceId !== params.filter.workspaceId) return false;
    if (allowedSet && !allowedSet.has(c.sourceId)) return false;
    if (params.filter.region && c.region.toLowerCase() !== params.filter.region.toLowerCase()) {
      return false;
    }
    if (params.filter.docCategory && c.docCategory !== params.filter.docCategory) {
      return false;
    }
    if (params.filter.dateFrom && c.documentDate && c.documentDate < params.filter.dateFrom) return false;
    if (params.filter.dateTo && c.documentDate && c.documentDate > params.filter.dateTo) return false;
    return true;
  });

  if (filtered.length === 0) {
    return {
      results: [],
      zeroKeywordMatches: true,
      weakEvidence: true,
      confidenceLevel: 'low',
      contraryCount: 0,
      broadCoverage: broad,
      rankingMethod: 'hybrid-bm25-rrf-v2',
    };
  }

  // 2. Prepare BM25 corpus statistics
  const docCount = filtered.length;
  const docTokenArrays = filtered.map((ch) =>
    tokenize(`${ch.sourceTitle} ${ch.sectionRef} ${ch.cleanedExcerpt}`)
  );
  const avgDocLen =
    docTokenArrays.reduce((sum, toks) => sum + toks.length, 0) / Math.max(docCount, 1) || 1;
  const df = new Map<string, number>();
  for (const tk of uniqueQueryTokens) {
    let seen = 0;
    for (let i = 0; i < filtered.length; i++) {
      const hay = `${filtered[i].sourceTitle} ${filtered[i].sectionRef} ${filtered[i].cleanedExcerpt}`.toLowerCase();
      if (hay.includes(tk)) seen += 1;
    }
    df.set(tk, seen);
  }

  const k1 = 1.2;
  const b = 0.75;
  let totalKeywordHits = 0;
  const hasAnyEmbeddings = Boolean(
    params.queryEmbedding &&
      filtered.some((c) => Array.isArray(c.embedding) && c.embedding.length > 0)
  );

  const scored: ScoredChunk[] = filtered.map((chunk, idx) => {
    const titleSection = `${chunk.sourceTitle} ${chunk.sectionRef}`.toLowerCase();
    const haystack = `${titleSection} ${chunk.cleanedExcerpt.toLowerCase()}`;
    const docLen = Math.max(docTokenArrays[idx].length, 1);

    let bm25Raw = 0;
    let bm25Max = 0;
    let rawHits = 0;
    for (const tk of uniqueQueryTokens) {
      const docFreq = df.get(tk) || 0;
      const idf = Math.log(1 + (docCount - docFreq + 0.5) / (docFreq + 0.5));
      bm25Max += idf * 1.45;
      // Count occurrences in chunk (cap to avoid spammy repetition skewing rank)
      let tf = 0;
      for (const dt of docTokenArrays[idx]) {
        if (dt === tk || dt.includes(tk)) tf += 1;
        if (tf >= 6) break;
      }
      if (tf === 0 && haystack.includes(tk)) tf = 1;
      if (tf > 0) {
        rawHits += 1;
        const denom = tf + k1 * (1 - b + b * (docLen / avgDocLen));
        const titleBoost = titleSection.includes(tk) ? 1.25 : 1.0;
        bm25Raw += idf * ((tf * (k1 + 1)) / denom) * titleBoost;
      }
    }

    // Exact phrase & identifier code bonuses
    let bonus = 0;
    if (normalizedPhrase && haystack.includes(normalizedPhrase)) bonus += 0.14;
    for (const code of queryCodes) {
      if (code.length >= 2 && haystack.includes(code)) {
        bonus += 0.18;
        rawHits += 1;
      }
    }

    if (rawHits > 0) totalKeywordHits += 1;

    const keywordScore = Math.min(1, (bm25Max > 0 ? bm25Raw / bm25Max : 0) + bonus);
    const semanticScore = cosineSimilarity(params.queryEmbedding, chunk.embedding);
    const isContraryCandidate =
      CONTRARY_TERMS.some((term) => haystack.includes(term)) ||
      chunk.hasException ||
      chunk.hasNegation;

    return {
      chunk,
      semanticScore,
      keywordScore,
      rrfScore: 0,
      combinedScore: 0,
      isContraryCandidate,
      isAdjacentContext: false,
    };
  });

  // 3. Reciprocal Rank Fusion (RRF, k = 60) between keyword rank and semantic rank
  const kwRanked = [...scored].sort((a, b) => b.keywordScore - a.keywordScore);
  const semRanked = [...scored].sort((a, b) => b.semanticScore - a.semanticScore);
  const kwRankMap = new Map(kwRanked.map((item, idx) => [item.chunk.id, idx + 1]));
  const semRankMap = new Map(semRanked.map((item, idx) => [item.chunk.id, idx + 1]));

  for (const s of scored) {
    const kRank = kwRankMap.get(s.chunk.id) || scored.length;
    const sRank = semRankMap.get(s.chunk.id) || scored.length;
    const rrf = hasAnyEmbeddings ? 1 / (60 + kRank) + 1 / (60 + sRank) : 1 / (60 + kRank);
    s.rrfScore = Number((rrf * 30).toFixed(4));
    s.combinedScore =
      hasAnyEmbeddings && s.chunk.embedding
        ? 0.48 * s.semanticScore +
          0.36 * s.keywordScore +
          0.12 * s.rrfScore +
          (s.isContraryCandidate ? 0.04 : 0)
        : 0.78 * s.keywordScore +
          0.18 * s.rrfScore +
          (s.isContraryCandidate ? 0.04 : 0);
  }

  let picked: ScoredChunk[];
  if (broad) {
    // Source-diversity rerank: ensure every authorized source gets balanced representation
    const bySource = new Map<string, ScoredChunk[]>();
    for (const s of scored) {
      const list = bySource.get(s.chunk.sourceId) || [];
      list.push(s);
      bySource.set(s.chunk.sourceId, list);
    }
    const perSourceCap = Math.max(2, Math.floor(Math.max(topK, 14) / Math.max(bySource.size, 1)));
    const balanced: ScoredChunk[] = [];
    for (const list of bySource.values()) {
      list.sort(
        (a, b) =>
          b.combinedScore - a.combinedScore || a.chunk.pageNumber - b.chunk.pageNumber
      );
      balanced.push(...list.slice(0, perSourceCap));
    }
    balanced.sort(
      (a, b) =>
        b.combinedScore - a.combinedScore ||
        a.chunk.sourceTitle.localeCompare(b.chunk.sourceTitle) ||
        a.chunk.pageNumber - b.chunk.pageNumber
    );
    picked = balanced.slice(0, Math.max(topK, 14));
  } else {
    scored.sort(
      (a, b) =>
        b.combinedScore - a.combinedScore || a.chunk.pageNumber - b.chunk.pageNumber
    );
    picked = scored.slice(0, topK);

    // If zero keyword matches and no embeddings, still offer leading excerpts so LLM can explain gap honestly
    if (totalKeywordHits === 0 && !hasAnyEmbeddings) {
      const bySource = new Map<string, ScoredChunk>();
      for (const s of scored) {
        if (!bySource.has(s.chunk.sourceId)) bySource.set(s.chunk.sourceId, s);
      }
      picked = [...bySource.values(), ...scored]
        .filter((item, idx, arr) => arr.findIndex((x) => x.chunk.id === item.chunk.id) === idx)
        .slice(0, topK);
    } else if (!picked.some((p) => p.isContraryCandidate)) {
      const contraryExtra = scored.slice(topK).find((s) => s.isContraryCandidate);
      if (contraryExtra) picked = [...picked.slice(0, topK - 1), contraryExtra];
    }
  }

  // 4. Bidirectional adjacent-chunk context expansion (prev & next chunk in same source version)
  if (params.filter.includeAdjacent !== false && picked.length > 0 && picked.length < 22) {
    const pickedIds = new Set(picked.map((p) => p.chunk.id));
    const topSeeds = picked.slice(0, 3);
    const extras: ScoredChunk[] = [];
    for (const seed of topSeeds) {
      for (const delta of [-1, 1]) {
        const neighbor = filtered.find(
          (ch) =>
            ch.sourceId === seed.chunk.sourceId &&
            ch.versionNumber === seed.chunk.versionNumber &&
            ch.chunkIndex === seed.chunk.chunkIndex + delta &&
            !pickedIds.has(ch.id)
        );
        if (neighbor) {
          pickedIds.add(neighbor.id);
          extras.push({
            chunk: neighbor,
            semanticScore: seed.semanticScore * 0.72,
            keywordScore: 0,
            rrfScore: 0,
            combinedScore: seed.combinedScore * 0.72,
            isContraryCandidate: neighbor.hasException || neighbor.hasNegation,
            isAdjacentContext: true,
          });
        }
      }
    }
    picked = [...picked, ...extras].slice(0, Math.min(24, topK + 4));
  }

  const maxSem = Math.max(0, ...picked.map((p) => p.semanticScore));
  const maxKw = Math.max(0, ...picked.map((p) => p.keywordScore));
  const weakEvidence =
    (totalKeywordHits === 0 || maxKw < 0.16) && (!hasAnyEmbeddings || maxSem < 0.35);
  const confidenceLevel: 'high' | 'moderate' | 'low' = weakEvidence
    ? 'low'
    : (hasAnyEmbeddings && maxSem >= 0.62) || maxKw >= 0.55
    ? 'high'
    : 'moderate';

  return {
    results: picked,
    zeroKeywordMatches: totalKeywordHits === 0,
    weakEvidence,
    confidenceLevel,
    contraryCount: picked.filter((r) => r.isContraryCandidate).length,
    broadCoverage: broad,
    rankingMethod: hasAnyEmbeddings ? 'hybrid-bm25-rrf-v2 (vector+bm25)' : 'keyword-bm25-rrf-v2',
  };
}

/**
 * Strict server-side verifier confirming a quoted string exists verbatim in the retrieved source chunk.
 */
export function verifyQuoteAgainstExcerpt(quote: string, excerpt: string): boolean {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[“”"'`]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  const nq = norm(quote);
  const ne = norm(excerpt);
  if (nq.length < 10) return false;
  if (ne.includes(nq)) return true;
  if (nq.includes('...')) {
    const parts = nq.split('...').map((p) => p.trim()).filter((p) => p.length >= 12);
    return parts.length > 0 && parts.every((part) => ne.includes(part));
  }
  return false;
}
