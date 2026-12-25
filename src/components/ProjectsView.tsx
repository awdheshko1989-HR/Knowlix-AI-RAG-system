import React, { useState } from 'react';
import { FolderOpen, MessageSquarePlus, Plus, Trash2 } from 'lucide-react';
import type { CollectionRecord, SourceRecord } from '../../shared/types.ts';
import { apiRequest } from '../lib/api.ts';

interface ProjectsViewProps {
  workspaceId: string;
  collections: CollectionRecord[];
  sources: SourceRecord[];
  canEdit: boolean;
  onRefresh: () => void;
  onInspectSource: (sourceId: string) => void;
  onChatWithProject: (sourceIds: string[], title: string) => void;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  workspaceId,
  collections,
  sources,
  canEdit,
  onRefresh,
  onInspectSource,
  onChatWithProject,
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !canEdit) return;
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/collections`, {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), description: description.trim() }),
      });
      setName('');
      setDescription('');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create project.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!canEdit) return;
    await apiRequest(`/api/workspaces/${workspaceId}/collections/${id}`, { method: 'DELETE' });
    onRefresh();
  };

  return (
    <div className="flex-1 overflow-y-auto pane-scroll p-5 sm:p-6 lg:p-8 max-w-[1160px] w-full mx-auto space-y-6">
      <div className="glass-panel rounded-[26px] p-6">
        <h1 className="font-display text-[26px] font-bold text-[#26334A] dark:text-[#F4F6FF] flex items-center gap-2.5">
          <FolderOpen className="h-6 w-6 text-[#536DFE] dark:text-[#85DDD5]" />
          My Projects &amp; Collections
        </h1>
        <p className="mt-1 text-[14px] text-[#52607A] dark:text-[#A9B5D6]">
          Organize workspace documents into topic-specific projects and start chats scoped directly to each collection.
        </p>
      </div>

      {canEdit && (
        <form onSubmit={handleCreate} className="glass-panel rounded-[24px] p-5 space-y-3">
          <h2 className="font-display text-[16px] font-bold text-[#26334A] dark:text-[#F4F6FF]">
            Create New Project
          </h2>
          {error && <p className="text-[13px] text-[#DC2626] dark:text-[#F87171]">{error}</p>}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Project name (e.g. Q4 Budget Review, Line-4 SOPs)"
              className="md:col-span-5 glass-input rounded-2xl px-4 py-2.5 text-[13.5px]"
            />
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short description (optional)"
              className="md:col-span-5 glass-input rounded-2xl px-4 py-2.5 text-[13.5px]"
            />
            <button
              type="submit"
              disabled={busy}
              className="md:col-span-2 btn-electric rounded-full px-4 py-2.5 text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              Create
            </button>
          </div>
        </form>
      )}

      {collections.length === 0 ? (
        <div className="glass-panel rounded-[24px] p-10 text-center text-[14px] text-[#52607A] dark:text-[#A9B5D6]">
          No projects created in this workspace yet. Create one above or tag sources in your Knowledge Base.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {collections.map((col) => {
            const linked = sources.filter((s) => s.collectionId === col.id);
            const readyIds = linked.filter((s) => s.status === 'ready').map((s) => s.id);
            return (
              <div key={col.id} className="glass-panel rounded-[26px] p-5 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-display text-[17.5px] font-bold text-[#26334A] dark:text-[#F4F6FF]">
                        {col.name}
                      </h3>
                      {col.description && (
                        <p className="mt-0.5 text-[12.5px] text-[#52607A] dark:text-[#A9B5D6]">
                          {col.description}
                        </p>
                      )}
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => handleDelete(col.id)}
                        aria-label={`Delete ${col.name}`}
                        className="p-1.5 rounded-full text-[#DC2626] dark:text-[#F87171] hover:bg-white/60 dark:hover:bg-white/10 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <p className="text-[12px] font-medium text-[#536DFE] dark:text-[#85DDD5] tabular-nums">
                    {linked.length} source{linked.length === 1 ? '' : 's'} linked ({readyIds.length} ready)
                  </p>

                  {linked.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {linked.slice(0, 4).map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => onInspectSource(s.id)}
                          className="glass-sub rounded-full px-3 py-1 text-[11.5px] font-medium text-[#26334A] dark:text-[#EEF2FF] hover:bg-white/85 dark:hover:bg-white/15 truncate max-w-full cursor-pointer"
                        >
                          {s.title}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onChatWithProject(readyIds, col.name)}
                  className="btn-electric rounded-full px-4 py-2 text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                  Chat in Project
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
