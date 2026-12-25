import React, { useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  FolderOpen,
  Layers,
  MessageSquarePlus,
  Send,
  Sparkles,
  Wrench,
} from 'lucide-react';
import type {
  CollectionRecord,
  DashboardSummary,
  LanguageCode,
  SystemCapabilities,
  UserSettings,
  WorkspaceRecord,
  WorkspaceTemplate,
} from '../../shared/types.ts';
import { occupationLabel } from '../lib/api.ts';
import { AiOrb } from './AiOrb.tsx';

interface DashboardViewProps {
  workspace: WorkspaceRecord;
  workspaces: WorkspaceRecord[];
  collections: CollectionRecord[];
  summary: DashboardSummary | null;
  templates: WorkspaceTemplate[];
  settings: UserSettings;
  capabilities: SystemCapabilities | null;
  onQuickAsk: (prompt: string) => void;
  onNewChat: () => void;
  onOpenKnowledge: () => void;
  onOpenWorkspaces: () => void;
  onOpenProjects: () => void;
  onOpenTools: () => void;
  onOpenUsage: () => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onSelectThread: (threadId: string) => void;
  onInspectSource: (sourceId: string) => void;
  onChangeLanguage: (lang: LanguageCode) => void;
}

const LANGUAGE_CHOICES: Array<{ code: LanguageCode; label: string; native: string }> = [
  { code: 'en', label: 'English', native: 'EN' },
  { code: 'hi', label: 'हिन्दी', native: 'HI' },
  { code: 'hinglish', label: 'Hinglish', native: 'EN/HI' },
];

export const DashboardView: React.FC<DashboardViewProps> = ({
  workspace,
  workspaces,
  collections,
  summary,
  templates,
  settings,
  capabilities,
  onQuickAsk,
  onNewChat,
  onOpenKnowledge,
  onOpenWorkspaces,
  onOpenProjects,
  onOpenTools,
  onOpenUsage,
  onSelectWorkspace,
  onSelectThread,
  onInspectSource,
  onChangeLanguage,
}) => {
  const [quickInput, setQuickInput] = useState('');

  const handleOrbSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickInput.trim()) return;
    onQuickAsk(quickInput.trim());
    setQuickInput('');
  };

  const recommendedTemplates = templates
    .filter((t) => t.occupations.includes(workspace.occupation) || t.occupations.includes('general'))
    .slice(0, 3);

  return (
    <div className="flex-1 overflow-y-auto pane-scroll p-4 sm:p-6 lg:p-8 max-w-[1320px] w-full mx-auto space-y-6">
      {/* Top Aurora Trio & AI Orb Bento Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Column 1: AI Orb Listening Hero Card */}
        <section className="lg:col-span-5 glass-panel rounded-[28px] p-6 sm:p-7 flex flex-col items-center justify-between text-center min-h-[300px]">
          <div className="w-full flex items-center justify-between text-[12px] font-medium text-[#52607A] dark:text-[#C5CCF0]">
            <span>{occupationLabel(workspace.occupation)}</span>
            <span className="truncate max-w-[160px]">{workspace.name}</span>
          </div>

          <div className="flex flex-col items-center gap-4 my-3">
            <AiOrb size="lg" />
            <h1 className="font-display text-[26px] sm:text-[30px] font-bold leading-[1.15] text-[#26334A] dark:text-[#F4F6FF] max-w-[18ch]">
              Go Ahead, I&rsquo;m Listening. What&rsquo;s on your mind?
            </h1>
            <p className="text-[13px] text-[#52607A] dark:text-[#B8C2E0] max-w-[34ch]">
              Ask anything across your authorized documents with verified citations.
            </p>
          </div>

          <form onSubmit={handleOrbSubmit} className="w-full flex items-center gap-2 glass-strong rounded-full p-1.5 pl-4">
            <input
              type="text"
              value={quickInput}
              onChange={(e) => setQuickInput(e.target.value)}
              placeholder="Ask your knowledge base…"
              aria-label="Quick question for Knowlix AI"
              className="flex-1 min-w-0 bg-transparent text-[13.5px] text-[#26334A] dark:text-[#F4F6FF] placeholder:text-[#74829B] dark:placeholder:text-[#98A4C7] focus:outline-none"
            />
            <button
              type="submit"
              aria-label="Start chat with question"
              className="btn-electric inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full cursor-pointer"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </section>

        {/* Column 2 & 3: Colorful Aurora Feature Panels matching the visual inspiration */}
        <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-5">
          {/* Knowledge Base — Aqua Teal / Electric Blue */}
          <button
            type="button"
            onClick={onOpenKnowledge}
            className="aurora-teal group relative overflow-hidden rounded-[26px] border-2 border-white/80 dark:border-white/20 p-6 text-left flex flex-col justify-between min-h-[168px] shadow-[0_18px_40px_-16px_rgba(83,109,254,0.4)] hover:-translate-y-0.5 transition-all cursor-pointer"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="rounded-2xl bg-white/25 backdrop-blur-md p-2.5 text-white border border-white/35">
                <BookOpen className="h-5 w-5" />
              </div>
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#536DFE] shadow-md group-hover:scale-105 transition-transform">
                <ArrowUpRight className="h-4 w-4" />
              </span>
            </div>
            <div>
              <p className="text-[12.5px] font-medium text-white/90 tabular-nums">
                {summary?.readySources ?? 0} ready of {summary?.totalSources ?? 0} sources
              </p>
              <h2 className="mt-0.5 font-display text-[22px] font-bold text-white drop-shadow-xs">
                Knowledge Base
              </h2>
            </div>
          </button>

          {/* My Workspaces — Electric Blue / Soft Coral */}
          <button
            type="button"
            onClick={onOpenWorkspaces}
            className="aurora-rise group relative overflow-hidden rounded-[26px] border-2 border-white/80 dark:border-white/20 p-6 text-left flex flex-col justify-between min-h-[168px] shadow-[0_18px_40px_-16px_rgba(83,109,254,0.36)] hover:-translate-y-0.5 transition-all cursor-pointer"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="rounded-2xl bg-white/25 backdrop-blur-md p-2.5 text-white border border-white/35">
                <Layers className="h-5 w-5" />
              </div>
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/90 text-[#26334A] shadow-md group-hover:scale-105 transition-transform">
                <ArrowUpRight className="h-4 w-4" />
              </span>
            </div>
            <div>
              <p className="text-[12.5px] font-medium text-white/95 tabular-nums drop-shadow-xs">
                {workspaces.length} active workspace{workspaces.length === 1 ? '' : 's'}
              </p>
              <h2 className="mt-0.5 font-display text-[22px] font-bold text-white drop-shadow-xs">
                My Workspaces
              </h2>
            </div>
          </button>

          {/* AI Tools & Reports — Luminous Pearl / Pink / Indigo */}
          <button
            type="button"
            onClick={onOpenTools}
            className="aurora-pulse group relative overflow-hidden rounded-[26px] border-2 border-white/80 dark:border-white/20 p-6 text-left flex flex-col justify-between min-h-[168px] shadow-[0_18px_40px_-16px_rgba(38,51,74,0.35)] hover:-translate-y-0.5 transition-all cursor-pointer"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="rounded-2xl bg-[#26334A]/20 backdrop-blur-md p-2.5 text-white border border-white/35">
                <Wrench className="h-5 w-5" />
              </div>
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/90 text-[#26334A] shadow-md group-hover:scale-105 transition-transform">
                <ArrowUpRight className="h-4 w-4" />
              </span>
            </div>
            <div>
              <p className="text-[12.5px] font-medium text-white/90 tabular-nums drop-shadow-xs">
                {templates.length} templates · {summary?.reportsGenerated ?? 0} reports
              </p>
              <h2 className="mt-0.5 font-display text-[22px] font-bold text-white drop-shadow-xs">
                AI Tools &amp; Exports
              </h2>
            </div>
          </button>

          {/* Deep Insights / AI Assistant — Cyan / Midnight / Violet */}
          <button
            type="button"
            onClick={onNewChat}
            className="aurora-deep group relative overflow-hidden rounded-[26px] border-2 border-white/80 dark:border-white/20 p-6 text-left flex flex-col justify-between min-h-[168px] shadow-[0_18px_40px_-16px_rgba(92,51,255,0.42)] hover:-translate-y-0.5 transition-all cursor-pointer"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="rounded-2xl bg-white/15 backdrop-blur-md p-2.5 text-[#85DDD5] border border-white/25">
                <MessageSquarePlus className="h-5 w-5" />
              </div>
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/90 text-[#26334A] shadow-md group-hover:scale-105 transition-transform">
                <ArrowUpRight className="h-4 w-4" />
              </span>
            </div>
            <div>
              <p className="text-[12.5px] font-medium text-[#D9CCF5] tabular-nums">
                {summary?.totalChunks ?? 0} indexed passages
              </p>
              <h2 className="mt-0.5 font-display text-[22px] font-bold text-white">
                AI Assistant Chat
              </h2>
            </div>
          </button>
        </div>
      </div>

      {/* Second Bento Row: Projects, Language Radio Selector, Subscription & Usage */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-5">
        {/* My Projects Card */}
        <section className="lg:col-span-4 glass-panel rounded-[26px] p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-[17px] font-bold text-[#26334A] dark:text-[#F4F6FF] flex items-center gap-2">
              <FolderOpen className="h-4 w-4 text-[#536DFE] dark:text-[#85DDD5]" />
              My Projects
            </h2>
            <button
              type="button"
              onClick={onOpenProjects}
              className="text-[12.5px] font-semibold text-[#536DFE] dark:text-[#85DDD5] hover:underline cursor-pointer"
            >
              Manage
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {collections.length === 0 ? (
              <p className="text-[13px] text-[#52607A] dark:text-[#A9B5D6]">
                No projects yet. Group documents into focused collections.
              </p>
            ) : (
              collections.slice(0, 6).map((col) => (
                <button
                  key={col.id}
                  type="button"
                  onClick={onOpenProjects}
                  className="glass-sub rounded-full px-3.5 py-2 text-[12.5px] font-medium text-[#26334A] dark:text-[#EEF2FF] hover:bg-white/80 dark:hover:bg-white/15 transition-colors cursor-pointer"
                >
                  {col.name}
                </button>
              ))
            )}
          </div>
          <button
            type="button"
            onClick={onOpenProjects}
            className="btn-electric rounded-full px-4 py-2.5 text-[13px] font-semibold w-full cursor-pointer"
          >
            Open Projects &amp; Collections
          </button>
        </section>

        {/* Language Selection Radio Card (matches reference inspiration) */}
        <section className="lg:col-span-3 glass-panel rounded-[26px] p-5 flex flex-col gap-3">
          <h2 className="font-display text-[17px] font-bold text-[#26334A] dark:text-[#F4F6FF]">
            Language Settings
          </h2>
          <div className="space-y-2">
            {LANGUAGE_CHOICES.map((opt) => {
              const active = settings.preferredLanguage === opt.code;
              return (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => onChangeLanguage(opt.code)}
                  className={`w-full flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-[13.5px] font-medium transition-all cursor-pointer ${
                    active
                      ? 'bg-white/85 dark:bg-white/15 text-[#26334A] dark:text-white shadow-sm border border-[#536DFE]/35'
                      : 'glass-sub text-[#46556F] dark:text-[#BAC5E2] hover:bg-white/75 dark:hover:bg-white/10'
                  }`}
                >
                  <span>
                    {opt.label}{' '}
                    <span className="text-[11px] font-mono opacity-65 ml-1">{opt.native}</span>
                  </span>
                  <span
                    className={`h-4 w-4 rounded-full border-2 flex items-center justify-center ${
                      active
                        ? 'border-[#536DFE] bg-[#536DFE]/15'
                        : 'border-[#9BA7C2] dark:border-[#6B7694]'
                    }`}
                  >
                    {active && <span className="h-2 w-2 rounded-full bg-[#536DFE] dark:bg-[#85DDD5]" />}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Subscription & Usage Card (honest real workspace metrics + plan preview) */}
        <section className="lg:col-span-5 glass-panel rounded-[26px] p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-display text-[19px] font-bold text-[#26334A] dark:text-[#F4F6FF]">
                  Subscription &amp; Usage
                </h2>
                <p className="text-[12.5px] text-[#52607A] dark:text-[#A9B5D6]">
                  Workspace overview · No billing active in starter mode
                </p>
              </div>
              <span className="font-mono text-[11.5px] font-semibold text-[#536DFE] dark:text-[#85DDD5] whitespace-nowrap">
                {settings.selectedModel}
              </span>
            </div>

            <div className="mt-4 space-y-2.5 text-[13px]">
              {[
                { label: 'Ready sources indexed', value: `${summary?.readySources ?? 0} / ${summary?.totalSources ?? 0}` },
                { label: 'Semantic vectors ready', value: `${summary?.embeddedChunks ?? 0} / ${summary?.totalChunks ?? 0}` },
                { label: 'Saved answers & reports', value: `${summary?.savedAnswers ?? 0} saved · ${summary?.reportsGenerated ?? 0} exported` },
                { label: 'AI engine status', value: capabilities?.geminiConfigured ? 'Gemini Connected' : 'Local Search Active' },
              ].map((row) => (
                <div key={row.label} className="flex items-center justify-between gap-2">
                  <span className="text-[#46556F] dark:text-[#BAC5E2]">{row.label}</span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#26334A] dark:text-[#F4F6FF] tabular-nums">
                    {row.value}
                    <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#22C55E] text-white">
                      <Check className="h-2.5 w-2.5" />
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onOpenUsage}
              className="btn-electric rounded-full px-4 py-2.5 text-[13px] font-semibold cursor-pointer whitespace-nowrap"
            >
              View Usage &amp; Plans
            </button>
            <button
              type="button"
              onClick={onOpenWorkspaces}
              className="glass-sub rounded-full px-4 py-2.5 text-[13px] font-semibold text-[#26334A] dark:text-[#EEF2FF] hover:bg-white/80 dark:hover:bg-white/15 transition-colors cursor-pointer whitespace-nowrap"
            >
              Switch Workspace
            </button>
          </div>
        </section>
      </div>

      {/* Third Row: Chat History, Recent Sources & Quick AI Templates */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <section className="glass-panel rounded-[24px] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-[16.5px] font-bold text-[#26334A] dark:text-[#F4F6FF]">
              Chat History
            </h2>
            <button
              type="button"
              onClick={onNewChat}
              className="text-[12.5px] font-semibold text-[#536DFE] dark:text-[#85DDD5] hover:underline cursor-pointer"
            >
              + New
            </button>
          </div>
          <div className="space-y-2">
            {(summary?.recentThreads || []).length === 0 ? (
              <p className="text-[13px] text-[#52607A] dark:text-[#A9B5D6]">
                Your recent workspace conversations will appear here.
              </p>
            ) : (
              summary!.recentThreads.slice(0, 4).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onSelectThread(t.id)}
                  className="w-full glass-sub flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-left text-[13px] font-medium text-[#26334A] dark:text-[#EEF2FF] hover:bg-white/85 dark:hover:bg-white/12 transition-colors cursor-pointer"
                >
                  <span className="truncate">{t.title}</span>
                  <ArrowUpRight className="h-3.5 w-3.5 text-[#536DFE] dark:text-[#85DDD5] shrink-0" />
                </button>
              ))
            )}
          </div>
        </section>

        <section className="glass-panel rounded-[24px] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-[16.5px] font-bold text-[#26334A] dark:text-[#F4F6FF]">
              Recent Sources
            </h2>
            <button
              type="button"
              onClick={onOpenKnowledge}
              className="text-[12.5px] font-semibold text-[#536DFE] dark:text-[#85DDD5] hover:underline cursor-pointer"
            >
              View all
            </button>
          </div>
          <div className="space-y-2">
            {(summary?.recentSources || []).length === 0 ? (
              <p className="text-[13px] text-[#52607A] dark:text-[#A9B5D6]">
                Upload PDFs, spreadsheets, docs, or web pages to begin.
              </p>
            ) : (
              summary!.recentSources.slice(0, 4).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onInspectSource(s.id)}
                  className="w-full glass-sub flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-left hover:bg-white/85 dark:hover:bg-white/12 transition-colors cursor-pointer"
                >
                  <span className="truncate text-[13px] font-medium text-[#26334A] dark:text-[#EEF2FF]">
                    {s.title}
                  </span>
                  <span
                    className={`text-[11.5px] font-semibold shrink-0 ${
                      s.hasUncertainFields
                        ? 'text-[#B45309] dark:text-[#FCD34D]'
                        : s.status === 'ready'
                        ? 'text-[#0F766E] dark:text-[#85DDD5]'
                        : 'text-[#64748B]'
                    }`}
                  >
                    {s.hasUncertainFields ? 'Review' : s.status === 'ready' ? 'Ready' : 'Pending'}
                  </span>
                </button>
              ))
            )}
          </div>
        </section>

        <section className="glass-panel rounded-[24px] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-[16.5px] font-bold text-[#26334A] dark:text-[#F4F6FF] flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-[#536DFE] dark:text-[#85DDD5]" />
              Quick Workflows
            </h2>
            <button
              type="button"
              onClick={onOpenTools}
              className="text-[12.5px] font-semibold text-[#536DFE] dark:text-[#85DDD5] hover:underline cursor-pointer"
            >
              All tools
            </button>
          </div>
          <div className="space-y-2">
            {recommendedTemplates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => onQuickAsk(tpl.promptTemplate)}
                className="w-full glass-sub flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-left hover:bg-white/85 dark:hover:bg-white/12 transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-semibold text-[#26334A] dark:text-[#EEF2FF]">
                    {tpl.title}
                  </p>
                  <p className="truncate text-[11.5px] text-[#52607A] dark:text-[#A9B5D6]">
                    {tpl.description}
                  </p>
                </div>
                <ArrowUpRight className="h-3.5 w-3.5 text-[#536DFE] dark:text-[#85DDD5] shrink-0" />
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Quick switcher strip for workspaces */}
      {workspaces.length > 1 && (
        <div className="glass-panel rounded-[22px] px-5 py-3 flex flex-wrap items-center gap-2.5">
          <span className="text-[12px] font-semibold text-[#52607A] dark:text-[#A9B5D6]">
            Switch Workspace:
          </span>
          {workspaces.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => onSelectWorkspace(w.id)}
              className={`rounded-full px-3.5 py-1.5 text-[12.5px] font-medium transition-all cursor-pointer ${
                w.id === workspace.id
                  ? 'btn-electric'
                  : 'glass-sub text-[#26334A] dark:text-[#EEF2FF] hover:bg-white/80 dark:hover:bg-white/12'
              }`}
            >
              {w.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
