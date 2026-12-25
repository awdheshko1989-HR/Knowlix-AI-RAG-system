import React, { useState } from 'react';
import { ArrowUpRight, Layers, Plus, Sparkles, Trash2 } from 'lucide-react';
import type { WorkspaceRecord } from '../../shared/types.ts';
import { apiRequest, occupationLabel } from '../lib/api.ts';

interface WorkspacesViewProps {
  workspaces: WorkspaceRecord[];
  activeWorkspaceId: string;
  onSelectWorkspace: (workspaceId: string) => void;
  onOpenNewModal: () => void;
  onRefreshWorkspaces: () => Promise<void>;
}

const AURORAS = ['aurora-teal', 'aurora-rise', 'aurora-pulse', 'aurora-deep'];

export const WorkspacesView: React.FC<WorkspacesViewProps> = ({
  workspaces,
  activeWorkspaceId,
  onSelectWorkspace,
  onOpenNewModal,
  onRefreshWorkspaces,
}) => {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSeedSample = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ workspace: WorkspaceRecord }>('/api/workspaces/seed-sample', {
        method: 'POST',
      });
      await onRefreshWorkspaces();
      onSelectWorkspace(res.workspace.id);
      setNotice(`Added sample workspace "${res.workspace.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create sample workspace.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (ws: WorkspaceRecord) => {
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/workspaces/${ws.id}`, { method: 'DELETE' });
      await onRefreshWorkspaces();
      setNotice(`Deleted workspace "${ws.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete workspace.');
    }
  };

  return (
    <div className="flex-1 overflow-y-auto pane-scroll p-5 sm:p-6 lg:p-8 max-w-[1220px] w-full mx-auto space-y-6">
      <div className="glass-panel rounded-[26px] p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-[26px] font-bold text-[#26334A] dark:text-[#F4F6FF] flex items-center gap-2.5">
            <Layers className="h-6 w-6 text-[#536DFE] dark:text-[#85DDD5]" />
            My Workspaces
          </h1>
          <p className="mt-1 text-[14px] text-[#52607A] dark:text-[#A9B5D6]">
            Keep departments, clients, job roles, and personal research strictly isolated with role-based permissions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={handleSeedSample}
            className="glass-sub rounded-full px-4 py-2 text-[13px] font-semibold text-[#26334A] dark:text-[#EEF2FF] hover:bg-white/85 dark:hover:bg-white/15 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#536DFE] dark:text-[#85DDD5]" />
            Add Sample Workspace
          </button>
          <button
            type="button"
            onClick={onOpenNewModal}
            className="btn-electric rounded-full px-4 py-2 text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Create Workspace
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-2xl border border-[#FCA5A5] bg-[#FEF2F2]/85 dark:bg-[#2B1214]/80 px-4 py-3 text-[13px] text-[#991B1B] dark:text-[#FECACA]">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-2xl border border-[#85DDD5] bg-[#F0FDFA]/85 dark:bg-[#0D2E2C]/80 px-4 py-3 text-[13px] text-[#0F766E] dark:text-[#85DDD5]">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {workspaces.map((ws, idx) => {
          const active = ws.id === activeWorkspaceId;
          const aurora = AURORAS[idx % AURORAS.length];
          return (
            <div
              key={ws.id}
              className={`glass-panel rounded-[26px] p-3 flex flex-col gap-3 transition-transform hover:-translate-y-0.5 ${
                active ? 'ring-2 ring-[#536DFE]/60 dark:ring-[#85DDD5]/60' : ''
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectWorkspace(ws.id)}
                className={`${aurora} rounded-[20px] p-5 text-left min-h-[136px] flex flex-col justify-between cursor-pointer border border-white/60`}
              >
                <div className="flex items-center justify-between gap-2 text-[11.5px] font-semibold text-white/95">
                  <span className="capitalize">{ws.workspaceType} · {ws.memberRole}</span>
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-[#26334A] shadow-sm">
                    <ArrowUpRight className="h-4 w-4" />
                  </span>
                </div>
                <div>
                  <h2 className="font-display text-[19px] font-bold text-white leading-snug drop-shadow-xs">
                    {ws.name}
                  </h2>
                  <p className="mt-0.5 text-[12px] text-white/90">{occupationLabel(ws.occupation)}</p>
                </div>
              </button>

              <div className="px-2 pb-1 flex items-center justify-between gap-2 text-[12.5px]">
                <span className="text-[#52607A] dark:text-[#A9B5D6] truncate">
                  {active ? 'Active Workspace' : `${ws.region}${ws.department ? ` · ${ws.department}` : ''}`}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onSelectWorkspace(ws.id)}
                    className="font-semibold text-[#536DFE] dark:text-[#85DDD5] hover:underline cursor-pointer"
                  >
                    {active ? 'Open' : 'Switch'}
                  </button>
                  {ws.memberRole === 'owner' && workspaces.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleDelete(ws)}
                      aria-label={`Delete ${ws.name}`}
                      className="p-1 text-[#DC2626] dark:text-[#F87171] hover:opacity-75 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
