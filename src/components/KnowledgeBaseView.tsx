import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  Database,
  FileUp,
  FolderPlus,
  KeyRound,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  ByokCredentialStatus,
  CollectionRecord,
  JobRecord,
  SourceRecord,
  SystemCapabilities,
} from '../../shared/types.ts';
import { ApiError, apiRequest, formatBytes } from '../lib/api.ts';

interface KnowledgeBaseViewProps {
  workspaceId: string;
  sources: SourceRecord[];
  jobs: JobRecord[];
  collections: CollectionRecord[];
  capabilities: SystemCapabilities | null;
  byokStatus?: ByokCredentialStatus | null;
  loading?: boolean;
  canEdit: boolean;
  onRefresh: () => void;
  onInspectSource: (sourceId: string) => void;
  onOpenSettings?: () => void;
}

export const KnowledgeBaseView: React.FC<KnowledgeBaseViewProps> = ({
  workspaceId,
  sources,
  jobs,
  collections,
  capabilities,
  byokStatus,
  loading = false,
  canEdit,
  onRefresh,
  onInspectSource,
  onOpenSettings,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [reindexingAll, setReindexingAll] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState('');
  const [filterCollection, setFilterCollection] = useState<string>('all');
  const [showPaste, setShowPaste] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [pasteTags, setPasteTags] = useState('');
  const [newColName, setNewColName] = useState('');
  const [showNewCol, setShowNewCol] = useState(false);

  const captureError = (err: unknown, fallback: string) => {
    setError(err instanceof Error ? err.message : fallback);
    if (err instanceof ApiError && err.data && typeof err.data === 'object' && 'code' in err.data) {
      const codeVal = (err.data as { code?: unknown }).code;
      setErrorCode(typeof codeVal === 'string' ? codeVal : null);
    } else {
      setErrorCode(null);
    }
  };

  const clearStatus = () => {
    setError(null);
    setErrorCode(null);
    setNotice(null);
  };

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!canEdit || !fileList || fileList.length === 0) return;
    setUploading(true);
    setError(null);
    setNotice(null);
    const warnings: string[] = [];
    let okCount = 0;

    for (const file of Array.from(fileList)) {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('title', file.name.replace(/\.[^.]+$/, ''));
      if (filterCollection !== 'all') fd.append('collectionId', filterCollection);

      try {
        const res = await apiRequest<{ duplicateWarning: string | null }>(
          `/api/workspaces/${workspaceId}/sources/upload`,
          { method: 'POST', body: fd }
        );
        okCount += 1;
        if (res.duplicateWarning) warnings.push(`${file.name}: ${res.duplicateWarning}`);
      } catch (err) {
        setError(err instanceof Error ? err.message : `Failed to upload ${file.name}.`);
      }
    }

    setUploading(false);
    if (okCount > 0) {
      setNotice(
        `Queued ${okCount} file${okCount === 1 ? '' : 's'} for extraction, chunking, and embedding.${
          warnings.length > 0 ? ` Duplicate check: ${warnings.join(' ')}` : ''
        }`
      );
      onRefresh();
    }
  };

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ duplicateWarning: string | null }>(
        `/api/workspaces/${workspaceId}/sources/text`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: pasteTitle,
            text: pasteText,
            tags: pasteTags.split(',').map((t) => t.trim()).filter(Boolean),
            collectionId: filterCollection !== 'all' ? filterCollection : null,
          }),
        }
      );
      setNotice(`Saved pasted text and queued indexing.${res.duplicateWarning ? ` ${res.duplicateWarning}` : ''}`);
      setPasteTitle('');
      setPasteText('');
      setPasteTags('');
      setShowPaste(false);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save pasted text.');
    }
  };

  const handleToggleSelect = async (source: SourceRecord) => {
    if (!canEdit) return;
    setError(null);
    setErrorCode(null);
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/sources/${source.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isSelected: !source.isSelected }),
      });
      onRefresh();
    } catch (err) {
      captureError(err, 'Could not update source selection.');
    }
  };

  const handleDelete = async (source: SourceRecord) => {
    if (!canEdit) return;
    clearStatus();
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/sources/${source.id}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      setNotice(`Removed "${source.title}" and purged derived chunks and vectors immediately.`);
      onRefresh();
    } catch (err) {
      captureError(err, 'Could not delete source.');
    }
  };

  const handleReprocess = async (source: SourceRecord) => {
    if (!canEdit) return;
    clearStatus();
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/sources/${source.id}/reprocess`, { method: 'POST' });
      setNotice(`Queued full reprocessing for "${source.title}".`);
      onRefresh();
    } catch (err) {
      captureError(err, 'Could not queue reprocessing.');
    }
  };

  const handleReindex = async (source: SourceRecord) => {
    if (!canEdit) return;
    clearStatus();
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/sources/${source.id}/reindex`, { method: 'POST' });
      setNotice(`Queued embedding re-index (${capabilities?.embeddingModel || 'gemini-embedding-2'}) for "${source.title}".`);
      onRefresh();
    } catch (err) {
      captureError(err, 'Could not queue embedding re-index.');
    }
  };

  const handleReindexAll = async () => {
    if (!canEdit || reindexingAll) return;
    clearStatus();
    setReindexingAll(true);
    try {
      const res = await apiRequest<{ queued: number; message?: string }>(
        `/api/workspaces/${workspaceId}/sources/reindex-all`,
        { method: 'POST' }
      );
      setNotice(
        res.message ||
          `Queued semantic vector generation for ${res.queued} source${res.queued === 1 ? '' : 's'}.`
      );
      onRefresh();
    } catch (err) {
      captureError(err, 'Could not start vector generation.');
    } finally {
      setReindexingAll(false);
    }
  };

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColName.trim() || !canEdit) return;
    clearStatus();
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/collections`, {
        method: 'POST',
        body: JSON.stringify({ name: newColName.trim() }),
      });
      setNewColName('');
      setShowNewCol(false);
      setNotice('Project collection created.');
      onRefresh();
    } catch (err) {
      captureError(err, 'Could not create project collection.');
    }
  };

  const filtered = sources.filter((s) => {
    if (filterCollection !== 'all' && s.collectionId !== filterCollection) return false;
    if (!filterQuery.trim()) return true;
    const q = filterQuery.toLowerCase();
    return `${s.title} ${s.fileName} ${s.docCategory} ${s.tags.join(' ')}`.toLowerCase().includes(q);
  });

  const activeJobs = jobs.filter((j) => j.status === 'queued' || j.status === 'running' || j.status === 'failed');
  const sourcesMissingVectors = sources.filter(
    (s) => s.status === 'ready' && s.chunkCount > 0 && s.embeddedChunkCount < s.chunkCount
  );

  return (
    <div className="flex-1 overflow-y-auto pane-scroll p-5 sm:p-6 lg:p-8 max-w-[1220px] w-full mx-auto space-y-5">
      <div className="glass-panel rounded-[26px] p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-[26px] font-bold text-[#26334A] dark:text-[#F4F6FF]">Knowledge Base</h1>
          <p className="mt-1 text-[14px] text-[#52607A] dark:text-[#A9B5D6]">
            Manage authorized documents, projects, versions, and embedding status for this workspace.
          </p>
        </div>
        {canEdit && (
          <div className="flex items-center gap-2 flex-wrap">
            {sourcesMissingVectors.length > 0 && (
              <button
                type="button"
                disabled={reindexingAll}
                onClick={handleReindexAll}
                className="glass-sub inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold text-[#536DFE] dark:text-[#85DDD5] hover:bg-white/85 dark:hover:bg-white/15 whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <Sparkles className={`h-3.5 w-3.5 ${reindexingAll ? 'animate-spin' : ''}`} />
                {reindexingAll ? 'Queuing…' : `Generate Vectors (${sourcesMissingVectors.length})`}
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowNewCol((v) => !v)}
              className="glass-sub inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold text-[#26334A] dark:text-[#EEF2FF] hover:bg-white/85 dark:hover:bg-white/15 whitespace-nowrap cursor-pointer"
            >
              <FolderPlus className="h-3.5 w-3.5 text-[#536DFE] dark:text-[#85DDD5]" />
              New Project
            </button>
            <button
              type="button"
              onClick={() => setShowPaste((v) => !v)}
              className="glass-sub inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold text-[#26334A] dark:text-[#EEF2FF] hover:bg-white/85 dark:hover:bg-white/15 whitespace-nowrap cursor-pointer"
            >
              Paste Text
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="btn-electric inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold whitespace-nowrap cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload Files
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              accept=".pdf,.docx,.txt,.md,.csv,.xlsx,.xls,.png,.jpg,.jpeg,.webp,.mp3,.wav,.m4a,.ogg,.mp4,.webm"
              onChange={(e) => {
                handleUploadFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>
        )}
      </div>

      {canEdit ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleUploadFiles(e.dataTransfer.files);
          }}
          className={`rounded-[26px] border-2 border-dashed px-6 py-7 text-center transition-all glass-panel ${
            dragging ? 'border-[#536DFE] scale-[1.005]' : 'border-white/85 dark:border-[#C9B9F0]/30'
          }`}
        >
          <div className="mx-auto mb-2.5 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#536DFE]/14 dark:bg-[#85DDD5]/15 text-[#536DFE] dark:text-[#85DDD5]">
            <FileUp className="h-6 w-6" />
          </div>
          <p className="text-[14.5px] font-semibold text-[#26334A] dark:text-[#F4F6FF]">
            {uploading ? 'Validating, uploading, and queuing extraction…' : 'Drag and drop authorized documents here'}
          </p>
          <p className="mt-1 text-[12.5px] text-[#52607A] dark:text-[#A9B5D6]">
            Supported: PDF · Scanned PDF · DOCX · TXT · Markdown · CSV/XLSX · PNG/JPG/WEBP · Audio/Video (up to 25 MB)
          </p>
          <p className="mt-1 text-[11.5px] text-[#64748B] dark:text-[#8E9BBF]">
            {capabilities?.unsupportedNotice || 'Unsupported formats (.doc, .ppt, .zip, executables) are rejected explicitly.'}
          </p>
        </div>
      ) : (
        <div className="glass-panel rounded-[22px] px-5 py-3.5 text-[13px] text-[#52607A] dark:text-[#A9B5D6]">
          You have read-only viewer access in this workspace. Ask an owner, admin, or editor to upload or remove sources.
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-[#FCA5A5] bg-[#FEF2F2]/90 dark:bg-[#2B1214]/85 px-4 py-3 text-[13px] text-[#991B1B] dark:text-[#FECACA] flex flex-wrap items-center justify-between gap-2.5"
        >
          <span className="flex-1 min-w-[200px]">{error}</span>
          {errorCode?.startsWith('BYOK_') && onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="btn-electric inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-semibold cursor-pointer whitespace-nowrap"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Connect Gemini Key
            </button>
          )}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-2xl border border-[#85DDD5] bg-[#F0FDFA]/90 dark:bg-[#0C2625]/85 px-4 py-3 text-[13px] text-[#0F766E] dark:text-[#85DDD5]">
          {notice}
        </div>
      )}
      {!error && canEdit && sourcesMissingVectors.length > 0 && byokStatus && byokStatus.status !== 'connected' && (
        <div className="glass-panel rounded-[22px] border border-[#FCD34D]/75 bg-[#FFFBEB]/75 dark:bg-[#271C08]/55 px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 text-[12.5px] text-[#92400E] dark:text-[#FDE68A]">
          <span>
            {sourcesMissingVectors.length} source{sourcesMissingVectors.length === 1 ? '' : 's'} currently use keyword BM25 search only. Connect your Gemini key to generate semantic vectors.
          </span>
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="font-semibold underline hover:opacity-80 cursor-pointer whitespace-nowrap"
            >
              Open AI Provider &amp; API Keys
            </button>
          )}
        </div>
      )}

      {showNewCol && canEdit && (
        <form onSubmit={handleCreateCollection} className="glass-panel rounded-[22px] flex items-center gap-2.5 p-3.5">
          <input
            type="text"
            required
            value={newColName}
            onChange={(e) => setNewColName(e.target.value)}
            placeholder="Project / collection name (e.g. SOPs, Policies, Research Papers)"
            className="flex-1 glass-input rounded-2xl px-4 py-2 text-[13.5px]"
          />
          <button type="submit" className="btn-electric rounded-full px-5 py-2 text-[13px] font-semibold cursor-pointer">
            Add
          </button>
        </form>
      )}

      {showPaste && canEdit && (
        <form onSubmit={handlePasteSubmit} className="glass-panel rounded-[24px] p-5 space-y-3">
          <h3 className="font-display text-[17px] font-bold text-[#26334A] dark:text-[#F4F6FF]">Paste Text or Notes</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              value={pasteTitle}
              onChange={(e) => setPasteTitle(e.target.value)}
              placeholder="Title (e.g. Meeting Minutes — Q2 Review)"
              className="glass-input rounded-2xl px-4 py-2.5 text-[13.5px]"
            />
            <input
              type="text"
              value={pasteTags}
              onChange={(e) => setPasteTags(e.target.value)}
              placeholder="Tags (comma-separated)"
              className="glass-input rounded-2xl px-4 py-2.5 text-[13.5px]"
            />
          </div>
          <textarea
            required
            rows={5}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder="Paste procedure steps, notes, specs, or excerpts here…"
            className="w-full glass-input rounded-2xl px-4 py-3 text-[13.5px] leading-relaxed"
          />
          <div className="flex items-center gap-2">
            <button type="submit" className="btn-electric rounded-full px-5 py-2 text-[13px] font-semibold cursor-pointer">
              Save &amp; Index
            </button>
            <button
              type="button"
              onClick={() => setShowPaste(false)}
              className="rounded-full px-4 py-2 text-[13px] text-[#52607A] dark:text-[#A9B5D6] hover:text-[#26334A] dark:hover:text-white cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {activeJobs.length > 0 && (
        <div className="glass-panel rounded-[22px] border border-[#FCD34D] bg-[#FFFBEB]/80 dark:bg-[#271C08]/75 px-5 py-3 flex items-center justify-between gap-4 text-[13px] text-[#92400E] dark:text-[#FDE68A]">
          <span>
            {activeJobs.length} background ingestion job{activeJobs.length === 1 ? '' : 's'} queued, running, or awaiting retry.
          </span>
          <button
            type="button"
            onClick={async () => {
              clearStatus();
              try {
                await apiRequest('/api/jobs/run', { method: 'POST' });
                setNotice('Processed pending ingestion queue.');
                onRefresh();
              } catch (err) {
                captureError(err, 'Could not process background queue.');
              }
            }}
            className="inline-flex items-center gap-1.5 font-semibold hover:underline cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Process Queue
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 glass-panel rounded-full p-1">
          <button
            type="button"
            onClick={() => setFilterCollection('all')}
            className={`px-3.5 py-1.5 text-[12.5px] font-semibold rounded-full whitespace-nowrap cursor-pointer ${
              filterCollection === 'all' ? 'btn-electric' : 'text-[#46556F] dark:text-[#BAC5E2]'
            }`}
          >
            All ({sources.length})
          </button>
          {collections.map((col) => (
            <button
              key={col.id}
              type="button"
              onClick={() => setFilterCollection(col.id)}
              className={`px-3.5 py-1.5 text-[12.5px] font-semibold rounded-full whitespace-nowrap cursor-pointer ${
                filterCollection === col.id ? 'btn-electric' : 'text-[#46556F] dark:text-[#BAC5E2]'
              }`}
            >
              {col.name}
            </button>
          ))}
        </div>

        <input
          type="search"
          value={filterQuery}
          onChange={(e) => setFilterQuery(e.target.value)}
          placeholder="Filter by title, tag, or type…"
          className="w-full sm:w-64 glass-input rounded-full px-4 py-2 text-[13px]"
        />
      </div>

      {loading && sources.length === 0 ? (
        <div className="glass-panel rounded-[26px] p-6 space-y-3" aria-busy="true" aria-label="Loading sources">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-12 rounded-2xl bg-white/55 dark:bg-white/10 animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="glass-panel rounded-[26px] p-10 text-center text-[14px] text-[#52607A] dark:text-[#A9B5D6]">
          No sources match your current filter. Upload a document or paste text above to begin.
        </div>
      ) : (
        <div className="overflow-x-auto glass-panel rounded-[26px]">
          <table className="w-full text-left border-collapse">
            <thead className="bg-white/45 dark:bg-white/5 text-[12px] font-semibold text-[#46556F] dark:text-[#C5CCF0] border-b border-white/65 dark:border-white/10">
              <tr>
                <th className="py-3.5 pl-5 pr-2 w-10">Use</th>
                <th className="py-3.5 px-3">Source</th>
                <th className="py-3.5 px-3">Status &amp; Index</th>
                <th className="py-3.5 px-3">Approval</th>
                <th className="py-3.5 px-3 text-right">Size</th>
                {canEdit && <th className="py-3.5 pl-3 pr-5 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/55 dark:divide-white/10 text-[13.5px]">
              {filtered.map((s) => (
                <tr key={s.id} className="hover:bg-white/45 dark:hover:bg-white/5 transition-colors">
                  <td className="py-3.5 pl-5 pr-2 align-top">
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => handleToggleSelect(s)}
                      aria-label={s.isSelected ? `Exclude ${s.title}` : `Include ${s.title}`}
                      className="text-[#536DFE] dark:text-[#85DDD5] disabled:opacity-50 cursor-pointer mt-0.5"
                    >
                      {s.isSelected ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4 opacity-50" />}
                    </button>
                  </td>
                  <td className="py-3.5 px-3 align-top">
                    <button
                      type="button"
                      onClick={() => onInspectSource(s.id)}
                      className="text-left font-semibold text-[#26334A] dark:text-white hover:text-[#536DFE] dark:hover:text-[#85DDD5] cursor-pointer"
                    >
                      {s.title}
                    </button>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-[#52607A] dark:text-[#A9B5D6] tabular-nums">
                      <span>{s.docCategory.replace('_', ' ')}</span>
                      <span aria-hidden="true">·</span>
                      <span>v{s.currentVersion}</span>
                      <span aria-hidden="true">·</span>
                      <span>{s.pageCount || 1} p</span>
                      <span aria-hidden="true">·</span>
                      <span>{s.chunkCount} chunks</span>
                    </div>
                    {s.duplicateOf && (
                      <p className="mt-1 text-[11.5px] text-[#B45309] dark:text-[#FCD34D]">Duplicate SHA-256 hash detected.</p>
                    )}
                    {s.hasUncertainFields && (
                      <p className="mt-1 inline-flex items-center gap-1 text-[11.5px] text-[#B45309] dark:text-[#FCD34D]">
                        <AlertTriangle className="h-3 w-3" />
                        {s.uncertainNotes.length} unclear item{s.uncertainNotes.length === 1 ? '' : 's'} flagged for review
                      </p>
                    )}
                  </td>
                  <td className="py-3.5 px-3 align-top text-[12.5px]">
                    <span
                      className={
                        s.status === 'ready'
                          ? 'text-[#0F766E] dark:text-[#85DDD5] font-semibold'
                          : s.status === 'failed'
                          ? 'text-[#DC2626] dark:text-[#F87171] font-semibold'
                          : 'text-[#B45309] dark:text-[#FCD34D] font-semibold'
                      }
                    >
                      {s.status === 'ready' ? 'Ready' : s.status === 'failed' ? 'Failed' : `${s.status.replace('_', ' ')} (${s.progressPct}%)`}
                    </span>
                    <p className="mt-0.5 text-[11px] font-mono text-[#52607A] dark:text-[#98A4C7] tabular-nums">
                      {s.embeddedChunkCount > 0
                        ? `${s.embeddingModel || 'vectors'} · ${s.embeddedChunkCount}/${s.chunkCount}`
                        : `Keyword BM25 · 0/${s.chunkCount} vec`}
                    </p>
                    {s.chunkCount > 0 && (
                      <div className="mt-1 h-1.5 w-24 rounded-full bg-white/55 dark:bg-white/10 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            s.embeddedChunkCount >= s.chunkCount
                              ? 'bg-[#16A34A]'
                              : s.embeddedChunkCount > 0
                              ? 'bg-[#536DFE]'
                              : 'bg-[#F59E0B]/65'
                          }`}
                          style={{
                            width: `${Math.max(
                              s.embeddedChunkCount === 0 ? 6 : 0,
                              Math.min(100, Math.round((s.embeddedChunkCount / s.chunkCount) * 100))
                            )}%`,
                          }}
                        />
                      </div>
                    )}
                  </td>
                  <td className="py-3.5 px-3 align-top text-[12.5px] text-[#52607A] dark:text-[#A9B5D6] whitespace-nowrap">
                    {s.approvalStatus === 'verified' ? 'Approved' : s.approvalStatus === 'draft' ? 'Draft' : 'Unverified'}
                  </td>
                  <td className="py-3.5 px-3 align-top text-right font-mono text-[12px] text-[#52607A] dark:text-[#A9B5D6] tabular-nums whitespace-nowrap">
                    {formatBytes(s.fileSize)}
                  </td>
                  {canEdit && (
                    <td className="py-3.5 pl-3 pr-5 align-top text-right whitespace-nowrap">
                      {confirmDeleteId === s.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleDelete(s)}
                            className="rounded-full bg-[#DC2626] px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-[#B91C1C] cursor-pointer"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="glass-sub rounded-full px-2.5 py-1 text-[11.5px] font-semibold text-[#46556F] dark:text-[#DCE2F6] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleReindex(s)}
                            title="Re-index embeddings"
                            aria-label={`Re-index embeddings for ${s.title}`}
                            className="p-1.5 rounded-full text-[#46556F] dark:text-[#BAC5E2] hover:bg-white/70 dark:hover:bg-white/10 cursor-pointer"
                          >
                            <Database className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReprocess(s)}
                            title="Reprocess document"
                            aria-label={`Reprocess ${s.title}`}
                            className="p-1.5 rounded-full text-[#46556F] dark:text-[#BAC5E2] hover:bg-white/70 dark:hover:bg-white/10 cursor-pointer"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(s.id)}
                            title="Delete and purge derived chunks/vectors"
                            aria-label={`Delete ${s.title}`}
                            className="p-1.5 rounded-full text-[#DC2626] dark:text-[#F87171] hover:bg-[#FEF2F2]/80 dark:hover:bg-[#2B1214]/70 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
