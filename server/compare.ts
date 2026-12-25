import type { DocCategory, SourceComparePair, SourceCompareResult } from '../shared/types.ts';

export interface ComparePageInput {
  pageNumber: number;
  cleanedText: string;
}

export interface CompareSourceInput {
  id: string;
  title: string;
  versionNumber: number;
  docCategory: DocCategory;
  pageCount: number;
  pages: ComparePageInput[];
}

interface ClauseItem {
  text: string;
  pageNumber: number;
  tokens: Set<string>;
  numericTokens: string[];
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'are', 'was', 'were', 'what', 'when',
  'where', 'which', 'who', 'why', 'how', 'does', 'did', 'can', 'could', 'would', 'should',
  'about', 'into', 'over', 'under', 'have', 'has', 'had', 'will', 'shall', 'may', 'been',
  'being', 'there', 'their', 'they', 'them', 'your', 'our', 'not', 'are', 'all', 'any',
  'also', 'per', 'via', 'only', 'such', 'than', 'then', 'its', 'but',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097F\s₹€£$%°./-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function extractNumericTokens(text: string): string[] {
  const regex =
    /\b\d+(?:[.,]\d+)?\s*(?:bar|psi|kpa|mpa|°c|°f|c|f|kg|g|mg|lb|mm|cm|m|km|ft|in|%|hr|hrs|hour|hours|min|mins|day|days|week|weeks|month|months|year|years|usd|eur|gbp|inr|rpm|hz|kw|mw|v|a)\b|\b\d{4}-\d{2}-\d{2}\b|\b(?:₹|€|£|\$)\s?\d+(?:[.,]\d+)?\b/gi;
  const matches = text.match(regex) || [];
  return Array.from(new Set(matches.map((m) => m.trim().replace(/\s+/g, ' '))));
}

function splitIntoClauses(pages: ComparePageInput[]): ClauseItem[] {
  const clauses: ClauseItem[] = [];
  for (const page of [...pages].sort((a, b) => a.pageNumber - b.pageNumber)) {
    const rawBlocks = page.cleanedText
      .split(/\n{1,}/)
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => line.length >= 18);

    for (const block of rawBlocks) {
      // Split very long paragraphs on sentence boundaries for cleaner side-by-side alignment
      const pieces =
        block.length > 340
          ? block
              .split(/(?<=[.!?।])\s+/)
              .map((p) => p.trim())
              .filter((p) => p.length >= 18)
          : [block];

      for (const piece of pieces) {
        const toks = tokenize(piece);
        if (toks.length === 0) continue;
        clauses.push({
          text: piece.slice(0, 480),
          pageNumber: page.pageNumber,
          tokens: new Set(toks),
          numericTokens: extractNumericTokens(piece),
        });
        if (clauses.length >= 60) return clauses;
      }
    }
  }
  return clauses;
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) {
    if (b.has(t)) inter += 1;
  }
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

/**
 * Deterministic, citation-honest comparison between two sources inside the same workspace.
 * Aligns identical, modified, and source-unique clauses plus numeric/date/unit deltas.
 */
export function buildLocalDocumentComparison(
  sourceA: CompareSourceInput,
  sourceB: CompareSourceInput
): SourceCompareResult {
  const clausesA = splitIntoClauses(sourceA.pages);
  const clausesB = splitIntoClauses(sourceB.pages);

  const matchedB = new Set<number>();
  const pairs: SourceComparePair[] = [];
  const numericChanges: Array<{ context: string; valueA: string | null; valueB: string | null }> = [];

  for (const a of clausesA) {
    let bestIdx = -1;
    let bestSim = 0;
    for (let j = 0; j < clausesB.length; j++) {
      if (matchedB.has(j)) continue;
      const sim = jaccardSimilarity(a.tokens, clausesB[j].tokens);
      if (sim > bestSim) {
        bestSim = sim;
        bestIdx = j;
      }
    }

    if (bestIdx >= 0 && bestSim >= 0.88 && a.text.toLowerCase() === clausesB[bestIdx].text.toLowerCase()) {
      const b = clausesB[bestIdx];
      matchedB.add(bestIdx);
      pairs.push({
        status: 'same',
        similarity: 1,
        textA: a.text,
        textB: b.text,
        pageA: a.pageNumber,
        pageB: b.pageNumber,
        numericTokensA: a.numericTokens,
        numericTokensB: b.numericTokens,
      });
    } else if (bestIdx >= 0 && bestSim >= 0.28) {
      const b = clausesB[bestIdx];
      matchedB.add(bestIdx);
      const isEffectivelySame = bestSim >= 0.9 && a.numericTokens.join('|') === b.numericTokens.join('|');
      pairs.push({
        status: isEffectivelySame ? 'same' : 'modified',
        similarity: Number(bestSim.toFixed(2)),
        textA: a.text,
        textB: b.text,
        pageA: a.pageNumber,
        pageB: b.pageNumber,
        numericTokensA: a.numericTokens,
        numericTokensB: b.numericTokens,
      });

      const setA = new Set(a.numericTokens.map((x) => x.toLowerCase()));
      const setB = new Set(b.numericTokens.map((x) => x.toLowerCase()));
      const diffA = a.numericTokens.filter((x) => !setB.has(x.toLowerCase()));
      const diffB = b.numericTokens.filter((x) => !setA.has(x.toLowerCase()));
      if (diffA.length > 0 || diffB.length > 0) {
        numericChanges.push({
          context: a.text.slice(0, 72),
          valueA: diffA.join(', ') || null,
          valueB: diffB.join(', ') || null,
        });
      }
    } else {
      pairs.push({
        status: 'only_a',
        similarity: 0,
        textA: a.text,
        textB: '',
        pageA: a.pageNumber,
        pageB: null,
        numericTokensA: a.numericTokens,
        numericTokensB: [],
      });
    }
  }

  for (let j = 0; j < clausesB.length; j++) {
    if (matchedB.has(j)) continue;
    const b = clausesB[j];
    pairs.push({
      status: 'only_b',
      similarity: 0,
      textA: '',
      textB: b.text,
      pageA: null,
      pageB: b.pageNumber,
      numericTokensA: [],
      numericTokensB: b.numericTokens,
    });
  }

  // Overall document token similarity & top shared themes
  const freqA = new Map<string, number>();
  const freqB = new Map<string, number>();
  for (const a of clausesA) for (const t of a.tokens) freqA.set(t, (freqA.get(t) || 0) + 1);
  for (const b of clausesB) for (const t of b.tokens) freqB.set(t, (freqB.get(t) || 0) + 1);

  const sharedScored: Array<[string, number]> = [];
  for (const [term, countA] of freqA.entries()) {
    const countB = freqB.get(term) || 0;
    if (countB > 0 && term.length >= 3) {
      sharedScored.push([term, Math.min(countA, countB)]);
    }
  }
  sharedScored.sort((x, y) => y[1] - x[1]);
  const sharedTerms = sharedScored.slice(0, 12).map(([t]) => t);

  const docSetA = new Set(freqA.keys());
  const docSetB = new Set(freqB.keys());
  const similarityPct = Math.round(jaccardSimilarity(docSetA, docSetB) * 100);

  // Order modified & unique clauses first so substantive differences appear right at the top
  const priority: Record<SourceComparePair['status'], number> = {
    modified: 0,
    only_a: 1,
    only_b: 2,
    same: 3,
  };
  pairs.sort((p1, p2) => priority[p1.status] - priority[p2.status]);

  const sameCount = pairs.filter((p) => p.status === 'same').length;
  const modifiedCount = pairs.filter((p) => p.status === 'modified').length;
  const onlyACount = pairs.filter((p) => p.status === 'only_a').length;
  const onlyBCount = pairs.filter((p) => p.status === 'only_b').length;

  return {
    mode: 'local_diff',
    modelUsed: null,
    sourceA: {
      id: sourceA.id,
      title: sourceA.title,
      versionNumber: sourceA.versionNumber,
      docCategory: sourceA.docCategory,
      pageCount: sourceA.pageCount,
    },
    sourceB: {
      id: sourceB.id,
      title: sourceB.title,
      versionNumber: sourceB.versionNumber,
      docCategory: sourceB.docCategory,
      pageCount: sourceB.pageCount,
    },
    similarityPct,
    stats: { sameCount, modifiedCount, onlyACount, onlyBCount },
    sharedTerms,
    numericChanges: numericChanges.slice(0, 12),
    pairs: pairs.slice(0, 80),
    aiAnalysis: null,
    note: null,
  };
}
