import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  RefreshCw,
  Save,
  Sparkles,
  X,
} from 'lucide-react';
import type { CitationItem, SourcePageRecord, SourceRecord } from '../../shared/types.ts';
import { apiRequest, formatTimestamp } from '../lib/api.ts';

interface SourceViewerProps {
  workspaceId: string;
  sourceId: string | null;
  activeCitation: CitationItem | null;
  canEdit: boolean;
  onClose: () => void;
  onSourceUpdated?: () => void;
}

type ViewerTab = 'document' | 'text_audit' | 'correct';

export const SourceViewer: React.FC<SourceViewerProps> = ({
  workspaceId,
  sourceId,
  activeCitation,
  canEdit,
  onClose,
  onSourceUpdated,
}) => {
  const [source, setSource] = useState<SourceRecord | null>(null);
  const [pages, setPages] = useState<SourcePageRecord[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [tab, setTab] = useState<ViewerTab>('document');
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draftText, setDraftText] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [summaryText, setSummaryText] = useState<string | null>(null);
  const [summaryModel, setSummaryModel] = useState<string | null>(null);
  const [summarizing, setSummarizing] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [pdfRenderError, setPdfRenderError] = useState<string | null>(null);
  const [pdfPageCount, setPdfPageCount] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!sourceId || !workspaceId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDownloadUrl(null);
    setSaveNote(null);
    setSummaryText(null);
    setSummaryModel(null);
    setSummaryError(null);

    Promise.all([
      apiRequest<{ source: SourceRecord; pages: SourcePageRecord[] }>(
        `/api/workspaces/${workspaceId}/sources/${sourceId}/pages`
      ),
      apiRequest<{ url: string }>(`/api/workspaces/${workspaceId}/sources/${sourceId}/download-link`).catch(
        () => ({ url: '' })
      ),
    ])
      .then(([pageRes, linkRes]) => {
        if (cancelled) return;
        setSource(pageRes.source);
        setPages(pageRes.pages);
        const startPage =
          activeCitation && activeCitation.sourceId === sourceId ? activeCitation.pageNumber : 1;
        setCurrentPage(Math.max(1, Math.min(startPage, Math.max(pageRes.pages.length, 1))));
        setDownloadUrl(linkRes.url || null);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load source.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [workspaceId, sourceId, activeCitation]);

  useEffect(() => {
    const p = pages.find((item) => item.pageNumber === currentPage);
    if (p) setDraftText(p.cleanedText);
  }, [currentPage, pages]);

  useEffect(() => {
    if (tab !== 'document') return;
    if (!source || !downloadUrl || source.mimeType !== 'application/pdf') return;
    let cancelled = false;
    setPdfRenderError(null);

    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        const workerUrl = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

        const loadingTask = pdfjs.getDocument({ url: downloadUrl });
        const pdf = await loadingTask.promise;
        if (cancelled) {
          await loadingTask.destroy();
          return;
        }
        setPdfPageCount(pdf.numPages);
        const safePageNum = Math.max(1, Math.min(currentPage, pdf.numPages));
        const page = await pdf.getPage(safePageNum);
        const baseViewport = page.getViewport({ scale: 1 });
        const containerW = renderWrapRef.current?.clientWidth || 380;
        const scale = Math.max(0.6, Math.min(1.6, (containerW - 28) / baseViewport.width));
        const viewport = page.getViewport({ scale });

        const canvas = canvasRef.current;
        if (!canvas || cancelled) {
          await loadingTask.destroy();
          return;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        await loadingTask.destroy();
      } catch (err) {
        if (!cancelled) {
          setPdfRenderError(
            err instanceof Error
              ? `PDF preview fallback active: ${err.message}`
              : 'PDF canvas preview unavailable; showing extracted text below.'
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [tab, source, downloadUrl, currentPage]);

  const handleSaveCorrection = async () => {
    if (!source || !currentPageRecord || !canEdit) return;
    setSaving(true);
    setSaveNote(null);
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/sources/${source.id}/pages/${currentPage}`, {
        method: 'PATCH',
        body: JSON.stringify({ cleanedText: draftText }),
      });
      setSaveNote('Saved correction and queued reprocessing.');
      setPages((prev) =>
        prev.map((p) =>
          p.pageNumber === currentPage
            ? { ...p, cleanedText: draftText, userCorrected: true, lowConfidence: false, uncertainSpans: [] }
            : p
        )
      );
      onSourceUpdated?.();
    } catch (err) {
      setSaveNote(err instanceof Error ? err.message : 'Could not save correction.');
    } finally {
      setSaving(false);
    }
  };

  const handleSummarize = async () => {
    if (!source || summarizing) return;
    setSummarizing(true);
    setSummaryError(null);
    try {
      const res = await apiRequest<{ summary: string; modelUsed?: string }>(
        `/api/workspaces/${workspaceId}/sources/${source.id}/summarize`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      setSummaryText(res.summary);
      setSummaryModel(res.modelUsed || null);
    } catch (err) {
      setSummaryError(err instanceof Error ? err.message : 'Unable to summarize this source.');
    } finally {
      setSummarizing(false);
    }
  };

  if (!sourceId) {
    return (
      <aside className="flex w-full lg:w-[370px] xl:w-[400px] shrink-0 flex-col glass-strong rounded-[28px] items-center justify-center p-8 text-center h-full">
        <div className="mb-3 rounded-2xl bg-[#536DFE]/12 dark:bg-white/10 p-3 text-[#536DFE] dark:text-[#85DDD5]">
          <FileText className="h-7 w-7" />
        </div>
        <p className="font-display text-[17px] font-bold text-[#26334A] dark:text-[#F4F6FF]">Source Viewer</p>
        <p className="mt-2 text-[13px] leading-relaxed text-[#52607A] dark:text-[#A9B5D6] max-w-[250px]">
          Click any citation like <span className="font-mono font-semibold text-[#536DFE] dark:text-[#85DDD5]">[1]</span> or open a document from your Knowledge Base to inspect the original page and excerpt.
        </p>
      </aside>
    );
  }

  const currentPageRecord = pages.find((p) => p.pageNumber === currentPage) || pages[0];
  const citationMatchesThisPage =
    activeCitation &&
    source &&
    activeCitation.sourceId === source.id &&
    activeCitation.pageNumber === currentPage;

  const totalPages = Math.max(pdfPageCount, pages.length, 1);

  return (
    <aside className="flex w-full lg:w-[410px] xl:w-[440px] shrink-0 flex-col glass-strong rounded-[28px] h-full overflow-hidden">
      <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-white/60 dark:border-white/10">
        <div className="min-w-0">
          <p className="truncate font-display text-[15.5px] font-bold text-[#26334A] dark:text-[#F4F6FF]">
            {source?.title || 'Loading source…'}
          </p>
          {source && (
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-[#52607A] dark:text-[#A9B5D6] tabular-nums">
              <span>v{source.currentVersion}</span>
              <span aria-hidden="true">·</span>
              <span>{source.docCategory.replace('_', ' ')}</span>
              <span aria-hidden="true">·</span>
              <span>
                {source.approvalStatus === 'verified' ? 'Approved' : source.approvalStatus === 'draft' ? 'Draft' : 'Unverified'}
              </span>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close source viewer"
          className="rounded-full p-1.5 text-[#52607A] hover:bg-white/65 dark:hover:bg-white/10 cursor-pointer shrink-0"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-white/50 dark:border-white/10">
        <div className="flex items-center gap-1 rounded-full glass-sub p-0.5">
          {([
            ['document', 'Original'],
            ['text_audit', 'Text Audit'],
            ...(canEdit ? [['correct', 'Correct']] : []),
          ] as Array<[ViewerTab, string]>).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1 text-[12px] font-semibold rounded-full whitespace-nowrap cursor-pointer transition-all ${
                tab === id ? 'btn-electric' : 'text-[#52607A] dark:text-[#BAC5E2]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 text-[12px] font-mono tabular-nums text-[#26334A] dark:text-[#DCE2F6]">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            aria-label="Previous page"
            className="p-1 rounded-full hover:bg-white/65 dark:hover:bg-white/10 disabled:opacity-35 cursor-pointer"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span>{currentPage}/{totalPages}</span>
          <button
            type="button"
            disabled={currentPage >= totalPages}
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            aria-label="Next page"
            className="p-1 rounded-full hover:bg-white/65 dark:hover:bg-white/10 disabled:opacity-35 cursor-pointer"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {citationMatchesThisPage && activeCitation && (
        <div className="mx-4 mt-3 rounded-2xl border border-[#536DFE]/30 bg-[#EEF1FF]/90 dark:bg-[#1E274E]/80 p-3 text-[12.5px] text-[#26334A] dark:text-[#EEF2FF]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold">
              Citation [{activeCitation.index}] · {activeCitation.sheetName ? `Sheet ${activeCitation.sheetName}` : `Page ${activeCitation.pageNumber}`}
            </span>
            <span className="font-mono text-[11px] text-[#536DFE] dark:text-[#85DDD5]">
              {activeCitation.precision === 'exact_box'
                ? 'Highlighted'
                : activeCitation.precision === 'timestamp'
                ? `${formatTimestamp(activeCitation.mediaStartSec)}–${formatTimestamp(activeCitation.mediaEndSec)}`
                : activeCitation.precision === 'web_snapshot'
                ? 'Web Snapshot'
                : 'Approximate'}
            </span>
          </div>
          <p className="mt-1 italic leading-snug text-[#46556F] dark:text-[#CBD5E1]">“{activeCitation.quote}”</p>
        </div>
      )}

      <div ref={renderWrapRef} className="flex-1 overflow-y-auto pane-scroll p-4 space-y-3">
        {loading && <p className="text-[13px] text-[#52607A] dark:text-[#A9B5D6]">Loading source page…</p>}
        {error && (
          <div className="rounded-2xl border border-[#FCA5A5] bg-[#FEF2F2]/90 dark:bg-[#2B1214]/85 p-3 text-[13px] text-[#991B1B] dark:text-[#FECACA]">
            {error}
          </div>
        )}

        {!loading && !error && source && tab === 'document' && (
          <div className="space-y-3">
            {currentPageRecord && currentPageRecord.uncertainSpans.length > 0 && (
              <div className="rounded-2xl border border-[#FCD34D] bg-[#FFFBEB]/85 dark:bg-[#271C08]/80 p-3 text-[12.5px] text-[#92400E] dark:text-[#FDE68A]">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Low-confidence / review item on page {currentPage}
                </div>
                <ul className="mt-1.5 space-y-1 list-disc pl-4">
                  {currentPageRecord.uncertainSpans.map((u, idx) => (
                    <li key={idx}><strong>{u.field}:</strong> {u.reason}</li>
                  ))}
                </ul>
              </div>
            )}

            {source.mimeType === 'application/pdf' && downloadUrl && !pdfRenderError ? (
              <div className="relative mx-auto w-fit rounded-2xl border border-white/80 bg-white shadow-sm overflow-hidden">
                <canvas ref={canvasRef} className="block max-w-full h-auto" />
                {citationMatchesThisPage && activeCitation?.bbox && (
                  <div
                    className="pdf-highlight-box absolute"
                    style={{
                      left: `${activeCitation.bbox.x * 100}%`,
                      top: `${activeCitation.bbox.y * 100}%`,
                      width: `${Math.max(4, activeCitation.bbox.w * 100)}%`,
                      height: `${Math.max(2.5, activeCitation.bbox.h * 100)}%`,
                    }}
                    title={activeCitation.quote}
                  />
                )}
              </div>
            ) : source.sourceKind === 'image' && downloadUrl ? (
              <div className="rounded-2xl border border-white/80 bg-white overflow-hidden">
                <img src={downloadUrl} alt={source.title} className="w-full h-auto object-contain" />
              </div>
            ) : (
              <div className="glass-sub rounded-2xl p-4">
                {pdfRenderError && <p className="mb-2 text-[12px] text-[#B45309] dark:text-[#FCD34D]">{pdfRenderError}</p>}
                {currentPageRecord?.sectionPath && (
                  <p className="mb-2 font-mono text-[11px] font-semibold text-[#536DFE] dark:text-[#85DDD5]">
                    {currentPageRecord.sectionPath}
                  </p>
                )}
                <pre className="whitespace-pre-wrap font-sans text-[13.5px] leading-relaxed text-[#26334A] dark:text-[#DCE2F6]">
                  {currentPageRecord?.cleanedText || 'No extracted text available for this page yet.'}
                </pre>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={summarizing}
                onClick={handleSummarize}
                className="btn-electric inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-semibold disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className={`h-3.5 w-3.5 ${summarizing ? 'animate-spin' : ''}`} />
                {summarizing ? 'Summarizing…' : 'AI Summary'}
              </button>
              {downloadUrl && (
                <a
                  href={downloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="glass-sub inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-semibold text-[#26334A] dark:text-[#EEF2FF]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Open Original
                </a>
              )}
              {source.sourceUrl && (source.sourceUrl.startsWith('https://') || source.sourceUrl.startsWith('http://')) && (
                <a
                  href={source.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="glass-sub inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-semibold text-[#26334A] dark:text-[#EEF2FF]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Web Source
                </a>
              )}
            </div>

            {summaryError && (
              <div role="alert" className="rounded-2xl border border-[#FCA5A5] bg-[#FEF2F2]/90 dark:bg-[#2B1214]/85 p-3 text-[12.5px] text-[#991B1B] dark:text-[#FECACA]">
                {summaryError}
              </div>
            )}

            {summaryText && (
              <div className="rounded-2xl border border-[#85DDD5]/80 bg-[#F0FDFA]/80 dark:bg-[#0C2625]/70 p-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11.5px] font-semibold text-[#0F766E] dark:text-[#85DDD5]">
                  <span>AI Summary (BYOK Draft)</span>
                  {summaryModel && <span className="font-mono opacity-80">{summaryModel}</span>}
                </div>
                <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-[#26334A] dark:text-[#E2E8F0]">
                  {summaryText}
                </p>
              </div>
            )}
          </div>
        )}

        {!loading && !error && source && tab === 'text_audit' && currentPageRecord && (
          <div className="space-y-3">
            <div className="glass-sub rounded-2xl p-3.5">
              <div className="flex items-center justify-between text-[12px] font-semibold text-[#26334A] dark:text-white">
                <span>Cleaned Text (retrieval)</span>
                <span className="font-mono text-[11px] text-[#536DFE] dark:text-[#85DDD5] tabular-nums">
                  Quality {(currentPageRecord.qualityScore * 100).toFixed(0)}%
                </span>
              </div>
              <pre className="mt-2 whitespace-pre-wrap font-sans text-[12.5px] leading-relaxed text-[#26334A] dark:text-[#DCE2F6]">
                {currentPageRecord.cleanedText || '(Empty)'}
              </pre>
            </div>
            {currentPageRecord.suppressedNoise.length > 0 && (
              <div className="rounded-2xl border border-[#FCD34D] bg-[#FFFBEB]/85 dark:bg-[#271C08]/80 p-3.5">
                <p className="text-[12px] font-semibold text-[#92400E] dark:text-[#FDE68A]">
                  Suppressed Noise ({currentPageRecord.suppressedNoise.length})
                </p>
                <ul className="mt-1.5 space-y-1 text-[12px] text-[#92400E] dark:text-[#FDE68A] list-disc pl-4">
                  {currentPageRecord.suppressedNoise.map((n, i) => <li key={i}>{n}</li>)}
                </ul>
              </div>
            )}
            <div className="glass-sub rounded-2xl p-3.5">
              <p className="text-[12px] font-semibold text-[#52607A] dark:text-[#A9B5D6]">Preserved Raw Text</p>
              <pre className="mt-2 whitespace-pre-wrap font-mono text-[11.5px] leading-relaxed text-[#52607A] dark:text-[#A9B5D6]">
                {currentPageRecord.rawText || '(Empty)'}
              </pre>
            </div>
          </div>
        )}

        {!loading && !error && source && tab === 'correct' && currentPageRecord && canEdit && (
          <div className="space-y-3">
            <div className="flex items-center gap-1.5 text-[12.5px] text-[#52607A] dark:text-[#A9B5D6]">
              <Edit3 className="h-3.5 w-3.5 text-[#536DFE] dark:text-[#85DDD5]" />
              <span>Edit extracted text for page {currentPage}. Saving re-indexes automatically.</span>
            </div>
            <textarea
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              rows={13}
              className="w-full glass-input rounded-2xl p-3 text-[13px] leading-relaxed"
            />
            {saveNote && <p className="text-[12.5px] text-[#0F766E] dark:text-[#85DDD5]">{saveNote}</p>}
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveCorrection}
                className="btn-electric inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-semibold disabled:opacity-50 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? 'Saving…' : 'Save & Reprocess'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await apiRequest(`/api/workspaces/${workspaceId}/sources/${source.id}/reprocess`, { method: 'POST' });
                    setSaveNote('Reprocessing job queued.');
                    onSourceUpdated?.();
                  } catch (err) {
                    setSaveNote(err instanceof Error ? err.message : 'Could not queue reprocessing.');
                  }
                }}
                className="glass-sub inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12.5px] font-semibold cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Reprocess
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
