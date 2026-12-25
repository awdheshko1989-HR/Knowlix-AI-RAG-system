import React, { useState } from 'react';
import { BookmarkPlus, Download, FileText, GitCompare, Globe, Play, PlugZap, Plus, Sparkles, Trash2 } from 'lucide-react';
import type {
  ByokCredentialStatus,
  CitationItem,
  OccupationDomain,
  ReportRecord,
  SavedAnswer,
  SavedPrompt,
  SourceRecord,
  WebsiteSource,
  WorkspaceTemplate,
} from '../../shared/types.ts';
import { apiRequest } from '../lib/api.ts';
import { DocumentCompareTool } from './DocumentCompareTool.tsx';
import { IntegrationsView } from './IntegrationsView.tsx';
import { WebsiteSourcesView } from './WebsiteSourcesView.tsx';

interface ReportsAndToolsViewProps {
  workspaceId: string;
  occupation: OccupationDomain;
  templates: WorkspaceTemplate[];
  savedPrompts: SavedPrompt[];
  reports: ReportRecord[];
  savedAnswers: SavedAnswer[];
  websites: WebsiteSource[];
  sources?: SourceRecord[];
  byokStatus?: ByokCredentialStatus | null;
  canEdit: boolean;
  onRunTemplateInChat: (prompt: string) => void;
  onRefresh: () => void;
  onOpenSettings?: () => void;
}

type ToolTab = 'workflows' | 'compare' | 'websites' | 'integrations';

export const ReportsAndToolsView: React.FC<ReportsAndToolsViewProps> = ({
  workspaceId,
  occupation,
  templates,
  savedPrompts,
  reports,
  savedAnswers,
  websites,
  sources = [],
  byokStatus,
  canEdit,
  onRunTemplateInChat,
  onRefresh,
  onOpenSettings,
}) => {
  const [toolTab, setToolTab] = useState<ToolTab>('workflows');
  const [title, setTitle] = useState('Workspace Knowledge Brief');
  const [format, setFormat] = useState<'pdf' | 'docx' | 'md'>('pdf');
  const [bodyText, setBodyText] = useState('');
  const [selectedAnswerId, setSelectedAnswerId] = useState('');
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showNewTpl, setShowNewTpl] = useState(false);
  const [tplTitle, setTplTitle] = useState('');
  const [tplDesc, setTplDesc] = useState('');
  const [tplPrompt, setTplPrompt] = useState('');

  const [showNewPrompt, setShowNewPrompt] = useState(false);
  const [spTitle, setSpTitle] = useState('');
  const [spPrompt, setSpPrompt] = useState('');
  const [spShared, setSpShared] = useState(true);

  const handleLoadSaved = (id: string) => {
    setSelectedAnswerId(id);
    const found = savedAnswers.find((sa) => sa.id === id);
    if (found) {
      setTitle(found.title);
      setBodyText(found.answer);
    }
  };

  const handleExport = async (e: React.FormEvent) => {
    e.preventDefault();
    setExporting(true);
    setError(null);
    setNotice(null);
    const linked = savedAnswers.find((sa) => sa.id === selectedAnswerId);
    const citations: CitationItem[] = linked ? linked.citations : [];

    try {
      const res = await apiRequest<{ downloadUrl: string; report: ReportRecord }>(
        `/api/workspaces/${workspaceId}/reports`,
        {
          method: 'POST',
          body: JSON.stringify({
            title,
            format,
            bodyText,
            citations,
            reportType: 'knowledge_brief',
          }),
        }
      );
      setNotice(`Generated ${format.toUpperCase()} draft report with ${citations.length} verified reference(s).`);
      onRefresh();
      const a = document.createElement('a');
      a.href = res.downloadUrl;
      a.download = res.report.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  const handleAddTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/api/templates', {
        method: 'POST',
        body: JSON.stringify({
          title: tplTitle,
          description: tplDesc,
          promptTemplate: tplPrompt,
          category: 'custom',
          occupations: [occupation],
        }),
      });
      setTplTitle('');
      setTplDesc('');
      setTplPrompt('');
      setShowNewTpl(false);
      setNotice('Custom template saved.');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save custom template.');
    }
  };

  const handleAddSavedPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/saved-prompts`, {
        method: 'POST',
        body: JSON.stringify({
          title: spTitle,
          prompt: spPrompt,
          occupation,
          sharedWithWorkspace: spShared,
        }),
      });
      setSpTitle('');
      setSpPrompt('');
      setShowNewPrompt(false);
      setNotice('Saved prompt added to workspace.');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save prompt.');
    }
  };

  const handleDeleteSavedPrompt = async (id: string, promptTitle: string) => {
    setError(null);
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/saved-prompts/${id}`, { method: 'DELETE' });
      setNotice(`Removed prompt "${promptTitle}".`);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove saved prompt.');
    }
  };

  const handleDeleteTemplate = async (id: string, templateTitle: string) => {
    setError(null);
    try {
      await apiRequest(`/api/templates/${id}`, { method: 'DELETE' });
      setNotice(`Removed template "${templateTitle}".`);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove template.');
    }
  };

  return (
    <div className="flex-1 overflow-y-auto pane-scroll p-5 sm:p-6 lg:p-8 max-w-[1200px] w-full mx-auto space-y-6">
      <div className="glass-panel rounded-[26px] p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-[26px] font-bold text-[#26334A] dark:text-[#F4F6FF]">
            AI Tools &amp; Exports
          </h1>
          <p className="mt-1 text-[14px] text-[#52607A] dark:text-[#A9B5D6]">
            Run reusable templates, save prompts, import public websites, inspect connected services, and export cited drafts.
          </p>
        </div>
        <div className="inline-flex flex-wrap items-center gap-1 glass-sub rounded-full p-1">
          {([
            ['workflows', 'Templates & Exports', Sparkles],
            ['compare', 'Compare Docs', GitCompare],
            ['websites', 'Web Sources', Globe],
            ['integrations', 'Integrations', PlugZap],
          ] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setToolTab(id)}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-semibold whitespace-nowrap cursor-pointer transition-all ${
                toolTab === id ? 'btn-electric' : 'text-[#46556F] dark:text-[#BAC5E2]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {toolTab === 'compare' ? (
        <DocumentCompareTool
          workspaceId={workspaceId}
          sources={sources}
          byokStatus={byokStatus}
          onOpenSettings={onOpenSettings}
        />
      ) : toolTab === 'websites' ? (
        <WebsiteSourcesView workspaceId={workspaceId} websites={websites} canEdit={canEdit} onRefresh={onRefresh} />
      ) : toolTab === 'integrations' ? (
        <IntegrationsView embedded />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowNewPrompt((v) => !v)}
              className="glass-sub inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold text-[#26334A] dark:text-[#EEF2FF] cursor-pointer"
            >
              <BookmarkPlus className="h-3.5 w-3.5 text-[#536DFE] dark:text-[#85DDD5]" />
              Save Prompt
            </button>
            <button
              type="button"
              onClick={() => setShowNewTpl((v) => !v)}
              className="glass-sub inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold text-[#26334A] dark:text-[#EEF2FF] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5 text-[#536DFE] dark:text-[#85DDD5]" />
              Custom Template
            </button>
          </div>

          {error && (
            <div role="alert" className="rounded-2xl border border-[#FCA5A5] bg-[#FEF2F2]/90 dark:bg-[#2B1214]/85 px-4 py-3 text-[13px] text-[#991B1B] dark:text-[#FECACA]">
              {error}
            </div>
          )}
          {notice && (
            <div role="status" className="rounded-2xl border border-[#85DDD5] bg-[#F0FDFA]/90 dark:bg-[#0C2625]/85 px-4 py-3 text-[13px] text-[#0F766E] dark:text-[#85DDD5]">
              {notice}
            </div>
          )}

          {showNewPrompt && (
            <form onSubmit={handleAddSavedPrompt} className="glass-panel rounded-[24px] p-5 space-y-3">
              <h3 className="font-display text-[16px] font-bold text-[#26334A] dark:text-[#F4F6FF]">Add Saved Prompt</h3>
              <input
                type="text"
                required
                value={spTitle}
                onChange={(e) => setSpTitle(e.target.value)}
                placeholder="Prompt title (e.g. Shift Safety Check)"
                className="w-full glass-input rounded-2xl px-4 py-2.5 text-[13.5px]"
              />
              <textarea
                required
                rows={3}
                value={spPrompt}
                onChange={(e) => setSpPrompt(e.target.value)}
                placeholder="Enter the prompt to reuse in this workspace…"
                className="w-full glass-input rounded-2xl px-4 py-2.5 text-[13.5px]"
              />
              <div className="flex items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-[12.5px] text-[#52607A] dark:text-[#A9B5D6] cursor-pointer">
                  <input type="checkbox" checked={spShared} onChange={(e) => setSpShared(e.target.checked)} className="accent-[#536DFE]" />
                  Share with workspace members
                </label>
                <button type="submit" className="btn-electric rounded-full px-5 py-2 text-[13px] font-semibold cursor-pointer">
                  Save Prompt
                </button>
              </div>
            </form>
          )}

          {showNewTpl && (
            <form onSubmit={handleAddTemplate} className="glass-panel rounded-[24px] p-5 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={tplTitle}
                  onChange={(e) => setTplTitle(e.target.value)}
                  placeholder="Template name"
                  className="glass-input rounded-2xl px-4 py-2.5 text-[13.5px]"
                />
                <input
                  type="text"
                  value={tplDesc}
                  onChange={(e) => setTplDesc(e.target.value)}
                  placeholder="Short description"
                  className="glass-input rounded-2xl px-4 py-2.5 text-[13.5px]"
                />
              </div>
              <textarea
                required
                rows={3}
                value={tplPrompt}
                onChange={(e) => setTplPrompt(e.target.value)}
                placeholder="Write reusable instructions to run against workspace sources…"
                className="w-full glass-input rounded-2xl px-4 py-2.5 text-[13.5px]"
              />
              <button type="submit" className="btn-electric rounded-full px-5 py-2 text-[13px] font-semibold cursor-pointer">
                Save Template
              </button>
            </form>
          )}

          {savedPrompts.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display text-[17px] font-bold text-[#26334A] dark:text-[#F4F6FF]">Saved Workspace Prompts</h2>
              <div className="glass-panel rounded-[24px] divide-y divide-white/55 dark:divide-white/10">
                {savedPrompts.map((sp) => (
                  <div key={sp.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                    <div className="min-w-0">
                      <p className="text-[14px] font-semibold text-[#26334A] dark:text-[#F4F6FF] truncate">{sp.title}</p>
                      <p className="text-[12.5px] text-[#52607A] dark:text-[#A9B5D6] truncate">{sp.prompt}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onRunTemplateInChat(sp.prompt)}
                        className="btn-electric inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-[12px] font-semibold cursor-pointer"
                      >
                        <Play className="h-3 w-3" />
                        Run
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSavedPrompt(sp.id, sp.title)}
                        aria-label={`Delete ${sp.title}`}
                        className="p-1.5 rounded-full text-[#DC2626] dark:text-[#F87171] hover:bg-white/60 dark:hover:bg-white/10 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {templates.map((tpl) => (
              <div key={tpl.id} className="glass-panel rounded-[24px] p-5 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-display text-[16px] font-bold text-[#26334A] dark:text-[#F4F6FF]">{tpl.title}</h3>
                    {!tpl.isSystem && (
                      <button
                        type="button"
                        onClick={() => handleDeleteTemplate(tpl.id, tpl.title)}
                        aria-label={`Delete ${tpl.title}`}
                        className="text-[#DC2626] dark:text-[#F87171] hover:opacity-75 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-[#52607A] dark:text-[#A9B5D6]">{tpl.description}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onRunTemplateInChat(tpl.promptTemplate)}
                  className="glass-sub rounded-full px-4 py-2 text-[12.5px] font-semibold text-[#536DFE] dark:text-[#85DDD5] inline-flex items-center justify-center gap-1.5 hover:bg-white/85 dark:hover:bg-white/15 cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5" />
                  Run in AI Assistant
                </button>
              </div>
            ))}
          </div>

          {/* Export Builder */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-[21px] font-bold text-[#26334A] dark:text-[#F4F6FF]">Export Cited Report</h2>
              <span className="text-[12px] text-[#52607A] dark:text-[#A9B5D6]">
                Exports are labeled as AI-generated drafts for human review.
              </span>
            </div>
            {error && (
              <div className="rounded-2xl border border-[#FCA5A5] bg-[#FEF2F2]/90 dark:bg-[#2B1214]/85 px-4 py-3 text-[13px] text-[#991B1B] dark:text-[#FECACA]">
                {error}
              </div>
            )}
            {notice && (
              <div className="rounded-2xl border border-[#85DDD5] bg-[#F0FDFA]/90 dark:bg-[#0C2625]/85 px-4 py-3 text-[13px] text-[#0F766E] dark:text-[#85DDD5]">
                {notice}
              </div>
            )}
            <form onSubmit={handleExport} className="glass-panel rounded-[26px] p-6 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                <div className="md:col-span-6">
                  <label className="block text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1">Report Title</label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full glass-input rounded-2xl px-4 py-2.5 text-[13.5px]"
                  />
                </div>
                <div className="md:col-span-4">
                  <label className="block text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1">Load Saved Answer</label>
                  <select
                    value={selectedAnswerId}
                    onChange={(e) => handleLoadSaved(e.target.value)}
                    className="w-full glass-input rounded-2xl px-3.5 py-2.5 text-[13.5px]"
                  >
                    <option value="">Write custom brief text</option>
                    {savedAnswers.map((sa) => (
                      <option key={sa.id} value={sa.id}>
                        {sa.title} ({sa.citations.length} refs)
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1">Format</label>
                  <select
                    value={format}
                    onChange={(e) => setFormat(e.target.value as 'pdf' | 'docx' | 'md')}
                    className="w-full glass-input rounded-2xl px-3.5 py-2.5 text-[13.5px]"
                  >
                    <option value="pdf">PDF</option>
                    <option value="docx">DOCX</option>
                    <option value="md">Markdown</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1">Report Body</label>
                <textarea
                  required
                  rows={6}
                  value={bodyText}
                  onChange={(e) => setBodyText(e.target.value)}
                  placeholder="Draft or load a saved answer above. Attached citations are included automatically in a verified references table."
                  className="w-full glass-input rounded-2xl px-4 py-3 text-[13.5px] leading-relaxed"
                />
              </div>

              <button
                type="submit"
                disabled={exporting}
                className="btn-electric inline-flex items-center gap-2 rounded-full px-6 py-2.5 text-[13.5px] font-semibold disabled:opacity-55 cursor-pointer"
              >
                <Download className="h-4 w-4" />
                {exporting ? 'Generating…' : `Generate & Download ${format.toUpperCase()}`}
              </button>
            </form>
          </section>

          {reports.length > 0 && (
            <section className="space-y-3">
              <h3 className="font-display text-[17px] font-bold text-[#26334A] dark:text-[#F4F6FF]">Export History</h3>
              <div className="glass-panel rounded-[24px] divide-y divide-white/55 dark:divide-white/10">
                {reports.map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-4 px-5 py-3.5 text-[13.5px]">
                    <div className="flex items-center gap-3 min-w-0">
                      <FileText className="h-4 w-4 text-[#536DFE] dark:text-[#85DDD5] shrink-0" />
                      <div className="min-w-0">
                        <p className="font-semibold text-[#26334A] dark:text-[#F4F6FF] truncate">{r.title}</p>
                        <p className="text-[12px] text-[#52607A] dark:text-[#A9B5D6] tabular-nums">
                          {r.format.toUpperCase()} · {r.citationCount} ref{r.citationCount === 1 ? '' : 's'} · {r.createdAt.slice(0, 10)}
                        </p>
                      </div>
                    </div>
                    {r.downloadToken && (
                      <a
                        href={`/api/files/${r.downloadToken}`}
                        download={r.fileName}
                        className="glass-sub inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-semibold text-[#26334A] dark:text-[#EEF2FF] shrink-0"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download
                      </a>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
