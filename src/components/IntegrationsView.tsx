import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Database, Download, Globe, RefreshCw, Sparkles } from 'lucide-react';
import type { IntegrationItem } from '../../shared/types.ts';
import { apiRequest } from '../lib/api.ts';

interface IntegrationsViewProps {
  embedded?: boolean;
}

export const IntegrationsView: React.FC<IntegrationsViewProps> = ({ embedded = false }) => {
  const [items, setItems] = useState<IntegrationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ integrations: IntegrationItem[] }>('/api/integrations');
      setItems(res.integrations);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load integrations status.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const iconFor = (cat: IntegrationItem['category']) => {
    if (cat === 'ai') return <Sparkles className="h-4 w-4 text-[#536DFE] dark:text-[#85DDD5]" />;
    if (cat === 'database') return <Database className="h-4 w-4 text-[#536DFE] dark:text-[#85DDD5]" />;
    if (cat === 'ingestion') return <Globe className="h-4 w-4 text-[#536DFE] dark:text-[#85DDD5]" />;
    return <Download className="h-4 w-4 text-[#536DFE] dark:text-[#85DDD5]" />;
  };

  const inner = (
    <div className="space-y-5">
      {!embedded && (
        <div className="glass-panel rounded-[26px] p-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-[26px] font-bold text-[#26334A] dark:text-[#F4F6FF]">Integrations</h1>
            <p className="mt-1 text-[14px] text-[#52607A] dark:text-[#A9B5D6]">
              Live status for server-managed services. Secrets stay exclusively in your hosting environment.
            </p>
          </div>
          <button
            type="button"
            onClick={load}
            className="glass-sub inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold text-[#26334A] dark:text-[#EEF2FF] cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh Status
          </button>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-2xl border border-[#FCA5A5] bg-[#FEF2F2]/90 dark:bg-[#2B1214]/85 px-4 py-3 text-[13px] text-[#991B1B] dark:text-[#FECACA]">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-[14px] text-[#52607A] dark:text-[#A9B5D6]">Checking service connections…</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {items.map((item) => (
            <div key={item.id} className="glass-panel rounded-[24px] p-5 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="rounded-2xl bg-[#536DFE]/12 dark:bg-white/10 p-2.5 shrink-0">
                    {iconFor(item.category)}
                  </div>
                  <div>
                    <h2 className="font-display text-[16px] font-bold text-[#26334A] dark:text-[#F4F6FF]">{item.name}</h2>
                    <p className="mt-0.5 text-[13px] text-[#52607A] dark:text-[#A9B5D6]">{item.description}</p>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1 text-[12px] font-semibold whitespace-nowrap shrink-0 ${
                    item.status === 'connected' || item.status === 'available'
                      ? 'text-[#0F766E] dark:text-[#85DDD5]'
                      : 'text-[#B45309] dark:text-[#FCD34D]'
                  }`}
                >
                  {item.status === 'not_configured' ? <Clock className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                  {item.status === 'connected' ? 'Connected' : item.status === 'available' ? 'Available' : 'Not Configured'}
                </span>
              </div>
              <p className="text-[12.5px] text-[#52607A] dark:text-[#A9B5D6]">{item.detail}</p>
              <p className="text-[12px] text-[#26334A]/80 dark:text-[#DCE2F6]/80">{item.configurationHint}</p>
            </div>
          ))}
        </div>
      )}

      <div className="glass-panel rounded-[22px] p-4 text-[13px] text-[#52607A] dark:text-[#A9B5D6] leading-relaxed">
        <strong className="text-[#26334A] dark:text-white">Future Connectors Roadmap:</strong> Third-party cloud drives (Google Drive, SharePoint, Notion, Slack) are intentionally not shown as connected until OAuth integrations are implemented. See <span className="font-mono text-[12px]">BEGINNER.md</span> for setup steps.
      </div>
    </div>
  );

  return embedded ? inner : (
    <div className="flex-1 overflow-y-auto pane-scroll p-5 sm:p-6 lg:p-8 max-w-[1080px] w-full mx-auto">
      {inner}
    </div>
  );
};
