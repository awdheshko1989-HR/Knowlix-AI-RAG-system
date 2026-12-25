import React from 'react';
import { Check, Database, FileBarChart2, MessageSquare, Sparkles } from 'lucide-react';
import type {
  ByokCredentialStatus,
  DashboardSummary,
  SystemCapabilities,
  UserSettings,
  WorkspaceRecord,
} from '../../shared/types.ts';
import { deriveAiEngineStatus } from '../../shared/aiStatus.ts';
import { AiOrb } from './AiOrb.tsx';

interface SubscriptionUsageViewProps {
  workspace: WorkspaceRecord;
  summary: DashboardSummary | null;
  settings: UserSettings;
  capabilities: SystemCapabilities | null;
  byokStatus?: ByokCredentialStatus | null;
  onOpenSettings: () => void;
  onOpenKnowledge: () => void;
}

export const SubscriptionUsageView: React.FC<SubscriptionUsageViewProps> = ({
  workspace,
  summary,
  settings,
  capabilities,
  byokStatus,
  onOpenSettings,
  onOpenKnowledge,
}) => {
  const engineStatus = deriveAiEngineStatus(byokStatus, summary);
  const usageCards = [
    { label: 'Ready Sources', value: summary?.readySources ?? 0, sub: `${summary?.totalSources ?? 0} total uploaded`, icon: Database },
    { label: 'Indexed Passages', value: summary?.totalChunks ?? 0, sub: `${summary?.embeddedChunks ?? 0} with vectors`, icon: Sparkles },
    { label: 'Active Chats', value: summary?.totalThreads ?? 0, sub: `${summary?.savedAnswers ?? 0} saved answers`, icon: MessageSquare },
    { label: 'Exported Reports', value: summary?.reportsGenerated ?? 0, sub: 'PDF, DOCX & MD drafts', icon: FileBarChart2 },
  ];

  const capabilitiesList = [
    'Multi-occupation isolated workspaces & role permissions',
    'Hybrid semantic + keyword retrieval with strict quote checks',
    'PDF, scanned OCR, DOCX, spreadsheets, notes & web snapshots',
    'Chat history search, saved prompts & reusable templates',
    'Portable JSON data export & permanent account deletion',
  ];

  return (
    <div className="flex-1 overflow-y-auto pane-scroll p-5 sm:p-6 lg:p-8 max-w-[1120px] w-full mx-auto space-y-6">
      <div className="glass-panel rounded-[26px] p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-[26px] font-bold text-[#26334A] dark:text-[#F4F6FF]">
            Subscription &amp; Usage
          </h1>
          <p className="mt-1 text-[14px] text-[#52607A] dark:text-[#A9B5D6]">
            Live usage for <strong>{workspace.name}</strong> and transparent plan overview. No payment processing or billing is active in this build.
          </p>
        </div>
        <AiOrb size="sm" />
      </div>

      {/* Live Usage Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {usageCards.map((card) => {
          const Icon = card.icon;
          return (
            <div key={card.label} className="glass-panel rounded-[24px] p-5 space-y-2">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-2xl bg-[#536DFE]/12 dark:bg-[#85DDD5]/15 text-[#536DFE] dark:text-[#85DDD5]">
                <Icon className="h-4 w-4" />
              </div>
              <p className="text-[12.5px] font-medium text-[#52607A] dark:text-[#A9B5D6]">{card.label}</p>
              <p className="font-display text-[30px] font-bold text-[#26334A] dark:text-[#F4F6FF] tabular-nums leading-none">
                {card.value}
              </p>
              <p className="text-[12px] text-[#64748B] dark:text-[#8E9BBF]">{card.sub}</p>
            </div>
          );
        })}
      </div>

      {/* Honest Plan Card inspired by reference layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 glass-panel rounded-[28px] p-6 sm:p-7 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-[24px] font-bold text-[#26334A] dark:text-[#F4F6FF]">
                Starter Workspace Edition
              </h2>
              <p className="mt-1 text-[13.5px] text-[#52607A] dark:text-[#A9B5D6]">
                Active Gemini model: <span className="font-mono text-[#536DFE] dark:text-[#85DDD5]">{settings.selectedModel}</span> · Storage:{' '}
                {capabilities?.storageMode === 'supabase' ? 'Supabase Connected' : 'Local Server Storage'}
              </p>
            </div>
            <span
              className={`glass-sub rounded-full px-3.5 py-1.5 text-[12px] font-semibold whitespace-nowrap ${
                engineStatus.tone === 'ok'
                  ? 'text-[#0F766E] dark:text-[#85DDD5]'
                  : engineStatus.tone === 'error'
                  ? 'text-[#DC2626] dark:text-[#F87171]'
                  : engineStatus.tone === 'warn'
                  ? 'text-[#B45309] dark:text-[#FCD34D]'
                  : 'text-[#536DFE] dark:text-[#85DDD5]'
              }`}
            >
              {engineStatus.label}
            </span>
          </div>

          <ul className="space-y-3 text-[13.5px] text-[#26334A] dark:text-[#EEF2FF]">
            {capabilitiesList.map((feat) => (
              <li key={feat} className="flex items-center justify-between gap-3 glass-sub rounded-2xl px-4 py-2.5">
                <span>{feat}</span>
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#22C55E] text-white">
                  <Check className="h-3 w-3" />
                </span>
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap gap-3 pt-1">
            <button
              type="button"
              onClick={onOpenKnowledge}
              className="btn-electric rounded-full px-6 py-2.5 text-[13.5px] font-semibold cursor-pointer"
            >
              Manage Workspace Sources
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="glass-sub rounded-full px-6 py-2.5 text-[13.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] hover:bg-white/80 dark:hover:bg-white/15 cursor-pointer"
            >
              Manage API Key &amp; Model
            </button>
          </div>
        </div>

        <div className="lg:col-span-5 aurora-teal rounded-[28px] border-2 border-white/80 dark:border-white/20 p-6 sm:p-7 text-white flex flex-col justify-between gap-6 shadow-[0_20px_44px_-16px_rgba(83,109,254,0.38)]">
          <div className="space-y-2">
            <p className="text-[12px] font-semibold uppercase tracking-wider text-white/85">
              Cost &amp; Quota Transparency
            </p>
            <h3 className="font-display text-[24px] font-bold leading-tight">
              Pay only for your own cloud usage
            </h3>
            <p className="text-[13.5px] leading-relaxed text-white/90">
              Knowlix AI runs strictly on your personal Gemini API key saved under <strong>Account Settings → AI Provider &amp; API Keys</strong>. Other users never consume your quota.
            </p>
          </div>
          <div className="rounded-2xl bg-white/20 backdrop-blur-md p-4 text-[12.5px] leading-relaxed text-white border border-white/30">
            <strong>Tip:</strong> Switch to <em>Gemini 3.5 Flash-Lite</em> inside Account Settings → AI Provider &amp; API Keys for lower cost and faster everyday queries, or monitor spend alerts in your Google Cloud / AI Studio console.
          </div>
        </div>
      </div>
    </div>
  );
};
