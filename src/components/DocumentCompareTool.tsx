import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  GitCompare,
  KeyRound,
  Sparkles,
} from 'lucide-react';
import type {
  ByokCredentialStatus,
  SourceComparePair,
  SourceCompareResult,
  SourceRecord,
} from '../../shared/types.ts';
import { ApiError, apiRequest } from '../lib/api.ts';

interface DocumentCompareToolProps {
  workspaceId: string;
  sources: SourceRecord[];
  byokStatus?: ByokCredentialStatus | null;
  onOpenSettings?: () => void;
}

export const DocumentCompareTool: React.FC<DocumentCompareToolProps> = ({
  workspaceId,
  sources,
  byokStatus,
  onOpenSettings,
}) => {
  const readySources = useMemo(
    () => sources.filter((s) => s.status === 'ready'),
    [sources]
  );

  const [sourceIdA, setSourceIdA] = useState<string>(() => readySources[0]?.id || '');
  const [sourceIdB, setSourceIdB] = useState<string>(() => readySources[1]?.id || '');
  const [mode, setMode] = useState<'local' | 'gemini'>(
    byokStatus?.status === 'connected' ? 'gemini' : 'local'
  );
  const [showMatching, setShowMatching] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [result, setResult] = useState<SourceCompareResult | null>(null);

  const handleSwap = () => {
    setSourceIdA(sourceIdB);
    setSourceIdB(sourceIdA);
  };

  const handleCompare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceIdA || !sourceIdB) {
      setError('Select two different ready sources to compare.');
      return;
    }
    if (sourceIdA === sourceIdB) {
      setError('Choose two different sources to compare side-by-side.');
      return;
    }
    setComparing(true);
    setError(null);
    setErrorCode(null);
    try {
      const res = await apiRequest<{ comparison: SourceCompareResult }>(
        `/api/workspaces/${workspaceId}/sources/compare`,
        {
          method: 'POST',
          body: JSON.stringify({ sourceIdA, sourceIdB, mode }),
        }
      );
      setResult(res.comparison);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to compare documents.');
      if (err instanceof ApiError && err.data && typeof err.data === 'object' && 'code' in err.data) {
        const codeVal = (err.data as { code?: unknown }).code;
        setErrorCode(typeof codeVal === 'string' ? codeVal : null);
      }
    } finally {
      setComparing(false);
    }
  };

  const visiblePairs: SourceComparePair[] = useMemo(() => {
    if (!result) return [];
    return showMatching ? result.pairs : result.pairs.filter((p) => p.status !== 'same');
  }, [result, showMatching]);

  if (readySources.length < 2) {
    return (
      <div className="glass-panel rounded-[26px] p-10 text-center space-y-3">
        <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#536DFE]/12 dark:bg-[#85DDD5]/15 text-[#536DFE] dark:text-[#85DDD5]">
          <GitCompare className="h-6 w-6" />
        </div>
        <h2 className="font-display text-[19px] font-bold text-[#26334A] dark:text-[#F4F6FF]">
          Upload at least two ready documents to compare
        </h2>
        <p className="text-[13.5px] text-[#52607A] dark:text-[#A9B5D6] max-w-md mx-auto">
          The comparison tool contrasts clauses, numeric limits, dates, and semantic differences side-by-side within this workspace.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Selector Card */}
      <form onSubmit={handleCompare} className="glass-panel rounded-[26px] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-[19px] font-bold text-[#26334A] dark:text-[#F4F6FF] flex items-center gap-2">
              <GitCompare className="h-4.5 w-4.5 text-[#536DFE] dark:text-[#85DDD5]" />
              Side-by-Side Document Comparison
            </h2>
            <p className="text-[13px] text-[#52607A] dark:text-[#A9B5D6]">
              Highlight modified clauses, numeric/date revisions, contradictions, and unique passages between two workspace sources.
            </p>
          </div>
          <div className="inline-flex items-center rounded-full glass-sub p-1 text-[12px]">
            <button
              type="button"
              onClick={() => setMode('local')}
              className={`px-3.5 py-1.5 rounded-full font-semibold whitespace-nowrap cursor-pointer ${
                mode === 'local' ? 'btn-electric' : 'text-[#46556F] dark:text-[#BAC5E2]'
              }`}
            >
              Local Diff (No AI)
            </button>
            <button
              type="button"
              onClick={() => setMode('gemini')}
              className={`inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full font-semibold whitespace-nowrap cursor-pointer ${
                mode === 'gemini' ? 'btn-electric' : 'text-[#46556F] dark:text-[#BAC5E2]'
              }`}
            >
              <Sparkles className="h-3 w-3" />
              AI Semantic (BYOK)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-3 items-end">
          <div>
            <label htmlFor="compareSourceA" className="block text-[12px] font-semibold text-[#46556F] dark:text-[#C5CCF0] mb-1">
              Document A (Baseline)
            </label>
            <select
              id="compareSourceA"
              value={sourceIdA}
              onChange={(e) => setSourceIdA(e.target.value)}
              className="w-full glass-input rounded-2xl px-4 py-2.5 text-[13.5px]"
            >
              <option value="">Choose first source…</option>
              {readySources.map((s) => (
                <option key={s.id} value={s.id} className="bg-white text-[#26334A]">
                  {s.title} (v{s.currentVersion})
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={handleSwap}
            title="Swap Document A and B"
            aria-label="Swap Document A and B"
            className="glass-sub h-10 w-10 rounded-full inline-flex items-center justify-center text-[#536DFE] dark:text-[#85DDD5] hover:bg-white/80 dark:hover:bg-white/15 cursor-pointer mx-auto"
          >
            <ArrowLeftRight className="h-4 w-4" />
          </button>

          <div>
            <label htmlFor="compareSourceB" className="block text-[12px] font-semibold text-[#46556F] dark:text-[#C5CCF0] mb-1">
              Document B (Comparison)
            </label>
            <select
              id="compareSourceB"
              value={sourceIdB}
              onChange={(e) => setSourceIdB(e.target.value)}
              className="w-full glass-input rounded-2xl px-4 py-2.5 text-[13.5px]"
            >
              <option value="">Choose second source…</option>
              {readySources.map((s) => (
                <option key={s.id} value={s.id} className="bg-white text-[#26334A]">
                  {s.title} (v{s.currentVersion})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-[12px] text-[#52607A] dark:text-[#A9B5D6]">
            {mode === 'gemini'
              ? byokStatus?.status === 'connected'
                ? 'Uses your connected Gemini API key to summarize semantic differences and conflicts.'
                : 'Requires a connected Gemini API key under Settings → AI Provider & API Keys.'
              : 'Runs deterministically on the server without consuming Gemini API quota.'}
          </p>
          <button
            type="submit"
            disabled={comparing || !sourceIdA || !sourceIdB}
            className="btn-electric inline-flex items-center gap-1.5 rounded-full px-6 py-2.5 text-[13.5px] font-semibold disabled:opacity-45 cursor-pointer"
          >
            <GitCompare className="h-4 w-4" />
            {comparing ? 'Comparing…' : 'Compare Documents'}
          </button>
        </div>
      </form>

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-[#FCA5A5] bg-[#FEF2F2]/90 dark:bg-[#2B1214]/85 px-4 py-3 text-[13px] text-[#991B1B] dark:text-[#FECACA] flex flex-wrap items-center justify-between gap-2.5"
        >
          <span>{error}</span>
          {errorCode?.startsWith('BYOK_') && (
            <div className="flex items-center gap-2 shrink-0">
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="btn-electric inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-semibold cursor-pointer"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Connect Gemini Key
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMode('local');
                  setError(null);
                  setErrorCode(null);
                }}
                className="glass-sub rounded-full px-3.5 py-1.5 text-[12px] font-semibold text-[#26334A] dark:text-[#EEF2FF] cursor-pointer"
              >
                Use Local Diff
              </button>
            </div>
          )}
        </div>
      )}

      {/* Results */}
      {result && (
        <div className="space-y-5">
          {/* Metrics Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {[
              { label: 'Vocabulary Overlap', value: `${result.similarityPct}%`, accent: 'text-[#536DFE] dark:text-[#85DDD5]' },
              { label: 'Modified Pairs', value: result.stats.modifiedCount, accent: 'text-[#B45309] dark:text-[#FCD34D]' },
              { label: 'Only in Doc A', value: result.stats.onlyACount, accent: 'text-[#BE123C] dark:text-[#FDA4AF]' },
              { label: 'Only in Doc B', value: result.stats.onlyBCount, accent: 'text-[#0F766E] dark:text-[#85DDD5]' },
              { label: 'Matching Clauses', value: result.stats.sameCount, accent: 'text-[#46556F] dark:text-[#C5CCF0]' },
            ].map((m) => (
              <div key={m.label} className="glass-panel rounded-[22px] px-4 py-3.5">
                <p className="text-[11.5px] font-medium text-[#52607A] dark:text-[#A9B5D6]">{m.label}</p>
                <p className={`mt-1 font-display text-[24px] font-bold tabular-nums leading-none ${m.accent}`}>
                  {m.value}
                </p>
              </div>
            ))}
          </div>

          {result.note && (
            <p className="text-[12.5px] text-[#52607A] dark:text-[#A9B5D6] px-1">
              {result.note}
            </p>
          )}

          {/* Optional AI Semantic Analysis */}
          {result.aiAnalysis && (
            <section className="glass-panel rounded-[26px] border border-[#85DDD5]/70 p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-[17px] font-bold text-[#26334A] dark:text-[#F4F6FF] flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-[#536DFE] dark:text-[#85DDD5]" />
                  AI Semantic Analysis (Draft for Review)
                </h3>
                {result.modelUsed && (
                  <span className="font-mono text-[11.5px] text-[#536DFE] dark:text-[#85DDD5]">
                    {result.modelUsed}
                  </span>
                )}
              </div>
              <p className="text-[13.5px] leading-relaxed text-[#26334A] dark:text-[#E2E8F0]">
                {result.aiAnalysis.summary}
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[12.5px]">
                <div className="glass-sub rounded-2xl p-3.5 space-y-1.5">
                  <p className="font-semibold text-[#536DFE] dark:text-[#85DDD5]">Key Differences</p>
                  <ul className="space-y-1 list-disc pl-4 text-[#26334A] dark:text-[#DCE2F6]">
                    {result.aiAnalysis.keyDifferences.length > 0
                      ? result.aiAnalysis.keyDifferences.map((d, i) => <li key={i}>{d}</li>)
                      : <li>No major semantic shifts flagged.</li>}
                  </ul>
                </div>
                <div className="rounded-2xl border border-[#FCD34D]/80 bg-[#FFFBEB]/75 dark:bg-[#271C08]/55 p-3.5 space-y-1.5">
                  <p className="font-semibold text-[#B45309] dark:text-[#FCD34D] flex items-center gap-1">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Contradictions
                  </p>
                  <ul className="space-y-1 list-disc pl-4 text-[#92400E] dark:text-[#FDE68A]">
                    {result.aiAnalysis.contradictions.length > 0
                      ? result.aiAnalysis.contradictions.map((c, i) => <li key={i}>{c}</li>)
                      : <li>None detected.</li>}
                  </ul>
                </div>
                <div className="rounded-2xl border border-[#85DDD5]/80 bg-[#F0FDFA]/75 dark:bg-[#0C2625]/55 p-3.5 space-y-1.5">
                  <p className="font-semibold text-[#0F766E] dark:text-[#85DDD5] flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Shared Agreements
                  </p>
                  <ul className="space-y-1 list-disc pl-4 text-[#0F766E] dark:text-[#CCFBF1]">
                    {result.aiAnalysis.agreements.length > 0
                      ? result.aiAnalysis.agreements.map((a, i) => <li key={i}>{a}</li>)
                      : <li>Minimal shared statements detected.</li>}
                  </ul>
                </div>
              </div>
            </section>
          )}

          {/* Numeric / Date Changes */}
          {result.numericChanges.length > 0 && (
            <section className="glass-panel rounded-[24px] p-5 space-y-3">
              <h3 className="font-display text-[15.5px] font-bold text-[#26334A] dark:text-[#F4F6FF]">
                Numeric, Unit &amp; Date Differences ({result.numericChanges.length})
              </h3>
              <div className="space-y-2">
                {result.numericChanges.map((nc, idx) => (
                  <div
                    key={idx}
                    className="glass-sub rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12.5px]"
                  >
                    <span className="text-[#46556F] dark:text-[#C5CCF0] truncate max-w-md">
                      {nc.context}…
                    </span>
                    <div className="flex items-center gap-2 font-mono text-[12px] shrink-0">
                      <span className="rounded-full bg-[#FFE4E6] dark:bg-[#4C0519]/70 text-[#9F1239] dark:text-[#FDA4AF] px-2.5 py-0.5">
                        A: {nc.valueA || '—'}
                      </span>
                      <span aria-hidden="true" className="text-[#64748B]">→</span>
                      <span className="rounded-full bg-[#CCFBF1] dark:bg-[#134E4A]/70 text-[#0F766E] dark:text-[#5EEAD4] px-2.5 py-0.5">
                        B: {nc.valueB || '—'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Side-by-Side Passages */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-[17px] font-bold text-[#26334A] dark:text-[#F4F6FF]">
                Side-by-Side Passages ({visiblePairs.length})
              </h3>
              <label className="inline-flex items-center gap-2 text-[12.5px] text-[#52607A] dark:text-[#A9B5D6] cursor-pointer">
                <input
                  type="checkbox"
                  checked={showMatching}
                  onChange={(e) => setShowMatching(e.target.checked)}
                  className="accent-[#536DFE]"
                />
                Show matching passages ({result.stats.sameCount})
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[12px] font-semibold text-[#46556F] dark:text-[#C5CCF0] px-2">
              <span className="truncate">Document A: {result.sourceA.title} (v{result.sourceA.versionNumber})</span>
              <span className="truncate">Document B: {result.sourceB.title} (v{result.sourceB.versionNumber})</span>
            </div>

            {visiblePairs.length === 0 ? (
              <div className="glass-panel rounded-[22px] p-6 text-center text-[13.5px] text-[#52607A] dark:text-[#A9B5D6]">
                No differing passages found between these two sources.
              </div>
            ) : (
              <div className="space-y-3">
                {visiblePairs.map((pair, idx) => {
                  const rowTone =
                    pair.status === 'modified'
                      ? 'border-[#FCD34D]/80 bg-[#FFFBEB]/60 dark:bg-[#271C08]/40'
                      : pair.status === 'only_a'
                      ? 'border-[#FDA4AF]/80 bg-[#FFF1F2]/60 dark:bg-[#3B0F1A]/35'
                      : pair.status === 'only_b'
                      ? 'border-[#5EEAD4]/80 bg-[#F0FDFA]/60 dark:bg-[#0C2625]/40'
                      : 'border-white/60 dark:border-white/10';
                  const badgeLabel =
                    pair.status === 'modified'
                      ? `Modified · ${Math.round(pair.similarity * 100)}% overlap`
                      : pair.status === 'only_a'
                      ? 'Only in Document A'
                      : pair.status === 'only_b'
                      ? 'Only in Document B'
                      : 'Matching';
                  return (
                    <div
                      key={idx}
                      className={`glass-panel rounded-[22px] border p-4 space-y-2 ${rowTone}`}
                    >
                      <span className="inline-block text-[11px] font-semibold uppercase tracking-wide text-[#46556F] dark:text-[#C5CCF0]">
                        {badgeLabel}
                      </span>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[13px] leading-relaxed">
                        <div className="glass-sub rounded-xl p-3">
                          {pair.textA ? (
                            <>
                              {pair.pageA && (
                                <p className="mb-1 font-mono text-[10.5px] text-[#64748B] dark:text-[#98A4C7]">
                                  p.{pair.pageA}
                                </p>
                              )}
                              <p className="text-[#26334A] dark:text-[#E2E8F0]">{pair.textA}</p>
                            </>
                          ) : (
                            <p className="italic text-[#94A3B8]">— Not present in Document A —</p>
                          )}
                        </div>
                        <div className="glass-sub rounded-xl p-3">
                          {pair.textB ? (
                            <>
                              {pair.pageB && (
                                <p className="mb-1 font-mono text-[10.5px] text-[#64748B] dark:text-[#98A4C7]">
                                  p.{pair.pageB}
                                </p>
                              )}
                              <p className="text-[#26334A] dark:text-[#E2E8F0]">{pair.textB}</p>
                            </>
                          ) : (
                            <p className="italic text-[#94A3B8]">— Not present in Document B —</p>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {result.sharedTerms.length > 0 && (
            <section className="glass-panel rounded-[22px] px-5 py-4 space-y-2">
              <p className="text-[12px] font-semibold text-[#52607A] dark:text-[#A9B5D6]">
                Top Shared Themes
              </p>
              <div className="flex flex-wrap gap-1.5">
                {result.sharedTerms.map((term) => (
                  <span
                    key={term}
                    className="glass-sub rounded-full px-3 py-1 text-[12px] font-medium text-[#26334A] dark:text-[#EEF2FF]"
                  >
                    {term}
                  </span>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
