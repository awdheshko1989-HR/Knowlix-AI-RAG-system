import React, { useState } from 'react';
import { Check, ExternalLink, Globe, RefreshCw, Trash2 } from 'lucide-react';
import type { WebsiteSource } from '../../shared/types.ts';
import { apiRequest } from '../lib/api.ts';

interface WebsiteSourcesViewProps {
  workspaceId: string;
  websites: WebsiteSource[];
  canEdit: boolean;
  onRefresh: () => void;
}

export const WebsiteSourcesView: React.FC<WebsiteSourcesViewProps> = ({
  workspaceId,
  websites,
  canEdit,
  onRefresh,
}) => {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [isSitemap, setIsSitemap] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/websites`, {
        method: 'POST',
        body: JSON.stringify({ url: url.trim(), title: title.trim() || undefined, isSitemap }),
      });
      setUrl('');
      setTitle('');
      setNotice('Imported public snapshot. Review below and click Approve & Index to include it in workspace answers.');
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to import website URL.');
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshSite = async (w: WebsiteSource) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ changed: boolean }>(
        `/api/workspaces/${workspaceId}/websites/${w.id}/refresh`,
        { method: 'POST' }
      );
      setNotice(res.changed ? `Fetched updated snapshot for "${w.title}". Review before approving.` : `"${w.title}" is unchanged.`);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Refresh failed.');
    }
  };

  const handleApprove = async (w: WebsiteSource) => {
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/workspaces/${workspaceId}/websites/${w.id}/approve`, { method: 'POST' });
      setNotice(`Approved "${w.title}" and queued indexing into this workspace.`);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval failed.');
    }
  };

  const handleDelete = async (w: WebsiteSource) => {
    await apiRequest(`/api/workspaces/${workspaceId}/websites/${w.id}`, { method: 'DELETE' });
    onRefresh();
  };

  return (
    <div className="space-y-5">
      {canEdit && (
        <form onSubmit={handleImport} className="glass-panel rounded-[24px] p-5 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <input
              type="url"
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.org/public-guide-or-documentation"
              className="md:col-span-7 glass-input rounded-2xl px-4 py-2.5 text-[13.5px]"
            />
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Label (optional)"
              className="md:col-span-3 glass-input rounded-2xl px-4 py-2.5 text-[13.5px]"
            />
            <button
              type="submit"
              disabled={busy}
              className="md:col-span-2 btn-electric inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-[13px] font-semibold disabled:opacity-55 whitespace-nowrap cursor-pointer"
            >
              <Globe className="h-3.5 w-3.5" />
              {busy ? 'Fetching…' : 'Import'}
            </button>
          </div>
          <label className="inline-flex items-center gap-2 text-[12.5px] text-[#52607A] dark:text-[#A9B5D6] cursor-pointer">
            <input
              type="checkbox"
              checked={isSitemap}
              onChange={(e) => setIsSitemap(e.target.checked)}
              className="rounded accent-[#536DFE]"
            />
            Treat URL as XML sitemap (extract public links)
          </label>
        </form>
      )}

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

      {websites.length === 0 ? (
        <div className="glass-panel rounded-[24px] p-8 text-center text-[14px] text-[#52607A] dark:text-[#A9B5D6]">
          No website sources added to this workspace yet.
        </div>
      ) : (
        <div className="space-y-4">
          {websites.map((w) => {
            const expanded = expandedId === w.id;
            const latest = w.snapshots[w.snapshots.length - 1];
            const prev = w.snapshots.length > 1 ? w.snapshots[w.snapshots.length - 2] : null;
            return (
              <div key={w.id} className="glass-panel rounded-[24px] p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="font-display text-[17px] font-bold text-[#26334A] dark:text-[#F4F6FF]">{w.title}</h3>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] text-[#52607A] dark:text-[#A9B5D6]">
                      {(w.url.startsWith('https://') || w.url.startsWith('http://')) && (
                        <a
                          href={w.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 hover:underline text-[#536DFE] dark:text-[#85DDD5] truncate max-w-[340px]"
                        >
                          {w.url}
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{w.snapshots.length} snapshot{w.snapshots.length === 1 ? '' : 's'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{w.lastStatus}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setExpandedId(expanded ? null : w.id)}
                      className="glass-sub rounded-full px-3.5 py-1.5 text-[12px] font-semibold text-[#26334A] dark:text-[#EEF2FF] cursor-pointer"
                    >
                      {expanded ? 'Hide Diff' : 'Compare Versions'}
                    </button>
                    {canEdit && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleRefreshSite(w)}
                          className="glass-sub inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-[12px] font-semibold text-[#26334A] dark:text-[#EEF2FF] cursor-pointer"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Refresh
                        </button>
                        {(!w.approved || (latest && !latest.approved)) && (
                          <button
                            type="button"
                            onClick={() => handleApprove(w)}
                            className="btn-electric inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-[12px] font-semibold cursor-pointer"
                          >
                            <Check className="h-3 w-3" />
                            Approve &amp; Index
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDelete(w)}
                          aria-label={`Remove ${w.title}`}
                          className="p-1.5 rounded-full text-[#DC2626] dark:text-[#F87171] hover:bg-white/60 dark:hover:bg-white/10 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {expanded && latest && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                    <div className="glass-sub rounded-2xl p-4">
                      <p className="text-[12px] font-semibold text-[#52607A] dark:text-[#A9B5D6]">
                        {prev ? `Previous Snapshot (v${prev.snapshotNumber})` : 'No previous version'}
                      </p>
                      <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#26334A] dark:text-[#DCE2F6] whitespace-pre-wrap">
                        {prev ? prev.cleanedText.slice(0, 700) : 'This is the first snapshot fetched for this URL.'}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-[#85DDD5] bg-[#F0FDFA]/80 dark:bg-[#0C2625]/70 p-4">
                      <p className="text-[12px] font-semibold text-[#0F766E] dark:text-[#85DDD5]">
                        Latest Snapshot (v{latest.snapshotNumber}) · {latest.approved ? 'Approved' : 'Pending Approval'}
                      </p>
                      <p className="mt-0.5 text-[11.5px] text-[#0F766E]/80 dark:text-[#85DDD5]/80">{latest.diffSummary}</p>
                      <p className="mt-1.5 text-[12.5px] leading-relaxed text-[#26334A] dark:text-[#EEF2FF] whitespace-pre-wrap">
                        {latest.cleanedText.slice(0, 700)}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
