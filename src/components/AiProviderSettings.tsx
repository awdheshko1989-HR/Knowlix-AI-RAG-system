import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  ByokConnectionStatus,
  ByokCredentialStatus,
  ByokStorageMode,
  ModelInfo,
  SystemCapabilities,
} from '../../shared/types.ts';
import { ApiError, apiRequest } from '../lib/api.ts';

interface AiProviderSettingsProps {
  selectedModel: string;
  capabilities: SystemCapabilities | null;
  onModelChanged: (model: string) => void;
  onStatusChanged?: (status: ByokCredentialStatus) => void;
}

const DEFAULT_MODELS: ModelInfo[] = [
  { id: 'gemini-helium', label: 'Gemini Helium (Recommended)', tier: 'standard', description: 'Balanced reasoning and speed.' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Fast)', tier: 'light', description: 'Fastest & lowest quota usage.' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon (Paid tier)', tier: 'paid', description: 'Requires a paid billing tier.' },
];

const STATUS_META: Record<
  ByokConnectionStatus,
  { label: string; badgeClass: string; detail: string }
> = {
  connected: {
    label: 'Connected',
    badgeClass:
      'border-[#85DDD5] bg-[#F0FDFA]/90 dark:bg-[#0C2625]/85 text-[#0F766E] dark:text-[#85DDD5]',
    detail: 'Your personal Gemini API key passed the latest connection test.',
  },
  untested: {
    label: 'Saved (Untested)',
    badgeClass:
      'border-[#93C5FD] bg-[#EFF6FF]/90 dark:bg-[#10203A]/85 text-[#1D4ED8] dark:text-[#93C5FD]',
    detail: 'Your key is encrypted and saved. Run Test Connection to verify access.',
  },
  invalid_key: {
    label: 'Invalid Key',
    badgeClass:
      'border-[#FCA5A5] bg-[#FEF2F2]/90 dark:bg-[#2B1214]/85 text-[#991B1B] dark:text-[#FECACA]',
    detail: 'Google rejected this API key. Check the key and replace it below.',
  },
  expired_key: {
    label: 'Expired Key',
    badgeClass:
      'border-[#FCA5A5] bg-[#FEF2F2]/90 dark:bg-[#2B1214]/85 text-[#991B1B] dark:text-[#FECACA]',
    detail: 'This API key has expired or been revoked. Generate a new key in Google AI Studio.',
  },
  quota_exceeded: {
    label: 'Quota Exceeded',
    badgeClass:
      'border-[#FCD34D] bg-[#FFFBEB]/90 dark:bg-[#271C08]/85 text-[#92400E] dark:text-[#FDE68A]',
    detail: 'Your Gemini API key hit its rate limit or billing quota.',
  },
  error: {
    label: 'Connection Error',
    badgeClass:
      'border-[#FCA5A5] bg-[#FEF2F2]/90 dark:bg-[#2B1214]/85 text-[#991B1B] dark:text-[#FECACA]',
    detail: 'The latest test could not complete. Try again or check your model choice.',
  },
  not_configured: {
    label: 'Not Connected',
    badgeClass:
      'border-white/70 dark:border-white/15 bg-white/60 dark:bg-white/10 text-[#46556F] dark:text-[#C5CCF0]',
    detail: 'Add your own Google Gemini API key to enable AI chat, OCR, embeddings, and summaries.',
  },
};

function storageBadgeLabel(mode: ByokStorageMode | undefined): string {
  if (mode === 'supabase_encrypted') return 'Supabase Encrypted Vault';
  if (mode === 'memory_ephemeral') return 'Dev Memory Vault (AES-256-GCM)';
  return 'Storage Unavailable';
}

export const AiProviderSettings: React.FC<AiProviderSettingsProps> = ({
  selectedModel,
  capabilities,
  onModelChanged,
  onStatusChanged,
}) => {
  const [credential, setCredential] = useState<ByokCredentialStatus | null>(null);
  const [models, setModels] = useState<ModelInfo[]>(DEFAULT_MODELS);
  const [loading, setLoading] = useState(true);

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [showReplaceForm, setShowReplaceForm] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const [busyAction, setBusyAction] = useState<'save_test' | 'save' | 'test' | 'discover' | 'remove' | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [discoverNote, setDiscoverNote] = useState<string | null>(null);

  const loadProviderStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ credential: ByokCredentialStatus; models: ModelInfo[] }>(
        '/api/settings/ai-provider'
      );
      setCredential(res.credential);
      onStatusChanged?.(res.credential);
      if (Array.isArray(res.models) && res.models.length > 0) {
        setModels(res.models);
      }
      setShowReplaceForm(!res.credential.configured);
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to load AI provider settings.',
      });
    } finally {
      setLoading(false);
    }
  }, [onStatusChanged]);

  useEffect(() => {
    loadProviderStatus();
  }, [loadProviderStatus]);

  const handleSaveKey = async (testAfterSave: boolean) => {
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setFeedback({ ok: false, message: 'Enter your Google Gemini API key before saving.' });
      return;
    }
    setBusyAction(testAfterSave ? 'save_test' : 'save');
    setFeedback(null);
    try {
      const res = await apiRequest<{
        credential: ByokCredentialStatus;
        testResult: { ok: boolean; message: string; latencyMs?: number } | null;
      }>('/api/settings/ai-provider/key', {
        method: 'PUT',
        body: JSON.stringify({
          apiKey: trimmed,
          selectedModel,
          testAfterSave,
        }),
      });
      // Immediately wipe raw key from component state so it is never kept in browser memory
      setApiKeyInput('');
      setShowKey(false);
      setCredential(res.credential);
      onStatusChanged?.(res.credential);
      setShowReplaceForm(false);
      setConfirmRemove(false);

      if (res.testResult) {
        setFeedback({ ok: res.testResult.ok, message: res.testResult.message });
      } else {
        setFeedback({
          ok: true,
          message: `API key encrypted and saved (version ${res.credential.keyVersion}). Run Test Connection to verify it.`,
        });
      }
    } catch (err) {
      setFeedback({
        ok: false,
        message:
          err instanceof ApiError
            ? err.message
            : err instanceof Error
            ? err.message
            : 'Unable to save API key.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestConnection = async () => {
    setBusyAction('test');
    setFeedback(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        message: string;
        credential: ByokCredentialStatus;
      }>('/api/settings/ai-provider/test', {
        method: 'POST',
        body: JSON.stringify({ model: selectedModel }),
      });
      setCredential(res.credential);
      onStatusChanged?.(res.credential);
      setFeedback({ ok: res.ok, message: res.message });
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Connection test failed.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDiscoverModels = async () => {
    setBusyAction('discover');
    setDiscoverNote('Checking models available to your API key…');
    try {
      const res = await apiRequest<{ connected: boolean; models: ModelInfo[]; note: string }>(
        '/api/models/discover'
      );
      if (Array.isArray(res.models) && res.models.length > 0) {
        setModels(res.models);
      }
      setDiscoverNote(res.note);
    } catch (err) {
      setDiscoverNote(err instanceof Error ? err.message : 'Unable to discover models.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveKey = async () => {
    setBusyAction('remove');
    setFeedback(null);
    try {
      const res = await apiRequest<{ ok: boolean; credential: ByokCredentialStatus }>(
        '/api/settings/ai-provider/key',
        { method: 'DELETE' }
      );
      setCredential(res.credential);
      onStatusChanged?.(res.credential);
      setConfirmRemove(false);
      setShowReplaceForm(true);
      setApiKeyInput('');
      setFeedback({ ok: true, message: 'Your saved Gemini API key has been permanently removed.' });
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Could not remove API key.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleModelSelectChange = async (nextModel: string) => {
    onModelChanged(nextModel);
    try {
      await apiRequest('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({ selectedModel: nextModel }),
      });
    } catch {
      // parent state remains updated and will persist on Save Preferences too
    }
  };

  const statusKey: ByokConnectionStatus = credential?.status || 'not_configured';
  const statusMeta = STATUS_META[statusKey];
  const isConfigured = Boolean(credential?.configured);
  const storageMode = credential?.storageMode || capabilities?.byokCredentialStorage;
  const encryptionReady = credential?.encryptionReady ?? capabilities?.byokEncryptionReady ?? false;

  const inputCls = 'w-full glass-input rounded-2xl px-4 py-2.5 text-[13.5px]';

  return (
    <section
      id="ai-provider-settings"
      className="glass-panel rounded-[26px] p-6 space-y-5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4.5 w-4.5 text-[#536DFE] dark:text-[#85DDD5]" />
            <h2 className="font-display text-[19px] font-bold text-[#26334A] dark:text-[#F4F6FF]">
              AI Provider &amp; API Keys
            </h2>
          </div>
          <p className="text-[13px] text-[#52607A] dark:text-[#A9B5D6] max-w-2xl">
            Bring your own Google Gemini API key. Every chat, embedding, OCR scan, transcription, summary, and background job uses <strong>your</strong> encrypted key — never the workspace owner&apos;s quota.
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1 text-[12px] font-semibold whitespace-nowrap ${statusMeta.badgeClass}`}
        >
          {statusKey === 'connected' ? (
            <CheckCircle2 className="h-3.5 w-3.5" />
          ) : (
            <AlertCircle className="h-3.5 w-3.5" />
          )}
          {loading ? 'Checking…' : statusMeta.label}
        </span>
      </div>

      {/* Security & Storage Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[12.5px]">
        <div className="glass-sub rounded-2xl px-4 py-3 space-y-0.5">
          <p className="text-[#64748B] dark:text-[#8E9BBF] font-medium">Provider</p>
          <p className="font-semibold text-[#26334A] dark:text-[#F4F6FF]">Google Gemini API (BYOK)</p>
        </div>
        <div className="glass-sub rounded-2xl px-4 py-3 space-y-0.5">
          <p className="text-[#64748B] dark:text-[#8E9BBF] font-medium">Key Vault</p>
          <p className="font-semibold text-[#26334A] dark:text-[#F4F6FF] flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-[#536DFE] dark:text-[#85DDD5] shrink-0" />
            <span className="truncate">{storageBadgeLabel(storageMode)}</span>
          </p>
        </div>
        <div className="glass-sub rounded-2xl px-4 py-3 space-y-0.5">
          <p className="text-[#64748B] dark:text-[#8E9BBF] font-medium">Encryption</p>
          <p
            className={`font-semibold ${
              encryptionReady
                ? 'text-[#0F766E] dark:text-[#85DDD5]'
                : 'text-[#B45309] dark:text-[#FCD34D]'
            }`}
          >
            {encryptionReady ? 'AES-256-GCM Ready' : 'BYOK_ENCRYPTION_KEY Missing'}
          </p>
        </div>
      </div>

      {/* Existing Saved Key Card */}
      {isConfigured && credential && (
        <div className="glass-sub rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <p className="text-[12px] font-medium text-[#52607A] dark:text-[#A9B5D6]">
                Saved Key Preview (full key is never shown again)
              </p>
              <p className="font-mono text-[14px] font-semibold text-[#26334A] dark:text-white">
                {credential.maskedKey || '••••••••••••'}
                <span className="ml-2 text-[11.5px] font-sans font-medium text-[#64748B] dark:text-[#8E9BBF]">
                  v{credential.keyVersion}
                </span>
              </p>
              <p className="text-[12px] text-[#52607A] dark:text-[#A9B5D6]">
                {credential.lastTestedAt
                  ? `Last tested: ${new Date(credential.lastTestedAt).toLocaleString()}`
                  : 'Not tested yet.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleTestConnection}
                className="btn-electric inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {busyAction === 'test' ? 'Testing…' : 'Test Connection'}
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => {
                  setShowReplaceForm((prev) => !prev);
                  setConfirmRemove(false);
                }}
                className="glass-panel rounded-full px-4 py-2 text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] cursor-pointer whitespace-nowrap"
              >
                {showReplaceForm ? 'Cancel Replace' : 'Replace Key'}
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => setConfirmRemove(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#FCA5A5] bg-[#FEF2F2]/85 dark:bg-[#2B1214]/75 px-3.5 py-2 text-[12.5px] font-semibold text-[#991B1B] dark:text-[#FECACA] cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove
              </button>
            </div>
          </div>

          {credential.lastErrorMessage && statusKey !== 'connected' && (
            <p className="text-[12.5px] text-[#991B1B] dark:text-[#FECACA] bg-[#FEF2F2]/75 dark:bg-[#2B1214]/65 rounded-xl px-3.5 py-2 border border-[#FCA5A5]/70">
              {credential.lastErrorMessage}
            </p>
          )}

          {confirmRemove && (
            <div className="rounded-2xl border border-[#FCA5A5] bg-[#FEF2F2]/90 dark:bg-[#2B1214]/85 p-3.5 flex flex-wrap items-center justify-between gap-3">
              <p className="text-[12.5px] font-medium text-[#991B1B] dark:text-[#FECACA]">
                Remove your encrypted Gemini API key? AI features will stop until you add a new key (Local Search continues working).
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmRemove(false)}
                  className="glass-sub rounded-full px-3.5 py-1.5 text-[12px] font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busyAction === 'remove'}
                  onClick={handleRemoveKey}
                  className="rounded-full bg-[#DC2626] px-4 py-1.5 text-[12px] font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50 cursor-pointer"
                >
                  {busyAction === 'remove' ? 'Removing…' : 'Confirm Remove'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Missing migration / unavailable storage banner */}
      {!isConfigured && credential?.lastErrorMessage && (
        <div
          role="alert"
          className="rounded-2xl border border-[#FCD34D] bg-[#FFFBEB]/90 dark:bg-[#271C08]/85 px-4 py-3 text-[12.5px] leading-relaxed text-[#92400E] dark:text-[#FDE68A]"
        >
          <strong>Setup needed:</strong> {credential.lastErrorMessage}
        </div>
      )}

      {/* Enter / Replace API Key Form */}
      {(!isConfigured || showReplaceForm) && (
        <div className="glass-sub rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="byokGeminiKeyInput"
              className="text-[13px] font-semibold text-[#26334A] dark:text-[#F4F6FF]"
            >
              {isConfigured ? 'Replace Google Gemini API Key' : 'Enter Google Gemini API Key'}
            </label>
            <a
              href="https://aistudio.google.com/apikey"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#536DFE] dark:text-[#85DDD5] hover:underline"
            >
              Get a key in Google AI Studio
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>

          <div className="relative flex items-center">
            <input
              id="byokGeminiKeyInput"
              type={showKey ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder="Paste your Gemini API key (e.g. AIza...)"
              className={`${inputCls} pr-11 font-mono`}
            />
            <button
              type="button"
              onClick={() => setShowKey((prev) => !prev)}
              aria-label={showKey ? 'Hide API key' : 'Show API key'}
              className="absolute right-3 p-1 text-[#64748B] hover:text-[#26334A] dark:hover:text-white cursor-pointer"
            >
              {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={busyAction !== null || !apiKeyInput.trim()}
              onClick={() => handleSaveKey(true)}
              className="btn-electric inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-[12.5px] font-semibold disabled:opacity-45 cursor-pointer whitespace-nowrap"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {busyAction === 'save_test' ? 'Saving & Testing…' : 'Save & Test Connection'}
            </button>
            <button
              type="button"
              disabled={busyAction !== null || !apiKeyInput.trim()}
              onClick={() => handleSaveKey(false)}
              className="glass-panel rounded-full px-4 py-2 text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] disabled:opacity-45 cursor-pointer whitespace-nowrap"
            >
              {busyAction === 'save' ? 'Saving…' : 'Save Only'}
            </button>
          </div>

          <p className="text-[12px] text-[#52607A] dark:text-[#A9B5D6] leading-relaxed">
            Your key is encrypted on the server with AES-256-GCM bound to your account ID and is never stored in browser storage, cookies, or logs.
          </p>
        </div>
      )}

      {/* Feedback Banner */}
      {feedback && (
        <div
          role="status"
          className={`rounded-2xl border px-4 py-2.5 text-[13px] ${
            feedback.ok
              ? 'border-[#85DDD5] bg-[#F0FDFA]/90 dark:bg-[#0C2625]/80 text-[#0F766E] dark:text-[#85DDD5]'
              : 'border-[#FCA5A5] bg-[#FEF2F2]/90 dark:bg-[#2B1214]/80 text-[#991B1B] dark:text-[#FECACA]'
          }`}
        >
          {feedback.message}
        </div>
      )}

      {/* Preferred Gemini Model & Discovery */}
      <div className="pt-3 border-t border-white/55 dark:border-white/10 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <label
              htmlFor="byokModelSelect"
              className="text-[13.5px] font-semibold text-[#26334A] dark:text-[#F4F6FF]"
            >
              Preferred Gemini Model
            </label>
            <p className="text-[12px] text-[#52607A] dark:text-[#A9B5D6]">
              Embeddings: {capabilities?.embeddingModel || 'gemini-embedding-2'} ({capabilities?.embeddingVersion || 'v1-768d'})
            </p>
          </div>
          <button
            type="button"
            disabled={busyAction !== null || !isConfigured}
            onClick={handleDiscoverModels}
            className="glass-sub inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-semibold text-[#26334A] dark:text-[#EEF2FF] disabled:opacity-45 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busyAction === 'discover' ? 'animate-spin' : ''}`} />
            Discover Models
          </button>
        </div>

        <select
          id="byokModelSelect"
          value={selectedModel}
          onChange={(e) => handleModelSelectChange(e.target.value)}
          className={inputCls}
        >
          {models.map((m) => (
            <option key={m.id} value={m.id} className="bg-white text-[#26334A]">
              {m.label}
            </option>
          ))}
        </select>

        {discoverNote && (
          <p className="text-[12px] text-[#52607A] dark:text-[#A9B5D6]">{discoverNote}</p>
        )}
      </div>

      {/* Dev Memory / Demo Notice (Honest Transparency) */}
      {storageMode === 'memory_ephemeral' && (
        <p className="text-[12px] rounded-2xl border border-[#FCD34D]/80 bg-[#FFFBEB]/80 dark:bg-[#271C08]/75 px-3.5 py-2.5 text-[#92400E] dark:text-[#FDE68A]">
          <strong>Local development mode:</strong> Saved keys are encrypted in an in-memory vault and cleared when the server restarts. They are never written to <span className="font-mono">.knowlix-data/store.json</span>. Connect Supabase and set <span className="font-mono">BYOK_ENCRYPTION_KEY</span> for persistent encrypted storage.
        </p>
      )}
    </section>
  );
};
