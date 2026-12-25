import React, { useEffect, useState } from 'react';
import {
  Check,
  Download,
  Globe2,
  Monitor,
  Moon,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sun,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  AuditEventRecord,
  LanguageCode,
  ModelInfo,
  OccupationDomain,
  SystemCapabilities,
  ThemeMode,
  UserPublic,
  UserSettings,
  WorkspaceMemberRecord,
  WorkspaceRecord,
  WorkspaceRole,
  WorkspaceType,
} from '../../shared/types.ts';
import { OCCUPATION_OPTIONS, apiRequest, getSessionToken } from '../lib/api.ts';

interface SettingsViewProps {
  user: UserPublic;
  settings: UserSettings;
  workspace: WorkspaceRecord | null;
  capabilities: SystemCapabilities | null;
  onUpdated: (user: UserPublic, settings: UserSettings) => void;
  onWorkspaceUpdated: (workspace: WorkspaceRecord) => void;
  onAccountDeleted: () => void;
}

const LOCALE_OPTIONS = [
  { value: 'en-GB', label: 'English (International / UK)' },
  { value: 'en-US', label: 'English (United States)' },
  { value: 'en-IN', label: 'English (India)' },
  { value: 'hi-IN', label: 'Hindi (India)' },
  { value: 'de-DE', label: 'German (Germany)' },
  { value: 'fr-FR', label: 'French (France)' },
  { value: 'es-ES', label: 'Spanish (Spain)' },
  { value: 'ja-JP', label: 'Japanese (Japan)' },
];

const TIMEZONE_OPTIONS = [
  'UTC',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
];

const CURRENCY_OPTIONS = ['USD', 'EUR', 'GBP', 'INR', 'JPY', 'CAD', 'AUD', 'SGD', 'AED'];

export const SettingsView: React.FC<SettingsViewProps> = ({
  user,
  settings,
  workspace,
  capabilities,
  onUpdated,
  onWorkspaceUpdated,
  onAccountDeleted,
}) => {
  const [fullName, setFullName] = useState(user.fullName);
  const [occupation, setOccupation] = useState<OccupationDomain>(user.occupation);
  const [organization, setOrganization] = useState(user.organization || '');
  const [preferredLanguage, setPreferredLanguage] = useState<LanguageCode>(settings.preferredLanguage);
  const [citationStyle, setCitationStyle] = useState<'inline-compact' | 'footnote'>(settings.citationStyle);
  const [theme, setTheme] = useState<ThemeMode>(settings.theme || 'light');
  const [locale, setLocale] = useState(settings.locale || 'en-GB');
  const [timezone, setTimezone] = useState(settings.timezone || 'UTC');
  const [currency, setCurrency] = useState(settings.currency || 'USD');
  const [unitSystem, setUnitSystem] = useState<'metric' | 'imperial'>(settings.unitSystem || 'metric');
  const [dateFormat, setDateFormat] = useState<'iso' | 'locale'>(settings.dateFormat || 'iso');
  const [analyticsEnabled, setAnalyticsEnabled] = useState(Boolean(settings.privacy?.analyticsEnabled));
  const [crashDiagnosticsEnabled, setCrashDiagnosticsEnabled] = useState(
    Boolean(settings.privacy?.crashDiagnosticsEnabled)
  );
  const [selectedModel, setSelectedModel] = useState(settings.selectedModel);

  const [models, setModels] = useState<ModelInfo[]>([]);
  const [discoverNote, setDiscoverNote] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testing, setTesting] = useState(false);

  const [saving, setSaving] = useState(false);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const isWorkspaceAdmin = Boolean(
    workspace && (workspace.memberRole === 'owner' || workspace.memberRole === 'admin')
  );
  const [wsName, setWsName] = useState(workspace?.name || '');
  const [wsDesc, setWsDesc] = useState(workspace?.description || '');
  const [wsType, setWsType] = useState<WorkspaceType>(workspace?.workspaceType || 'personal');
  const [wsOccupation, setWsOccupation] = useState<OccupationDomain>(workspace?.occupation || 'general');
  const [wsRegion, setWsRegion] = useState(workspace?.region || 'Global');
  const [wsDepartment, setWsDepartment] = useState(workspace?.department || '');
  const [wsRetentionDays, setWsRetentionDays] = useState(workspace?.retentionDays ?? 0);
  const [wsSaving, setWsSaving] = useState(false);
  const [wsNote, setWsNote] = useState<string | null>(null);

  const [members, setMembers] = useState<WorkspaceMemberRecord[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Exclude<WorkspaceRole, 'owner'>>('editor');
  const [memberNote, setMemberNote] = useState<string | null>(null);
  const [auditEvents, setAuditEvents] = useState<AuditEventRecord[]>([]);

  const [exportingData, setExportingData] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [deleteText, setDeleteText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    setFullName(user.fullName);
    setOccupation(user.occupation);
    setOrganization(user.organization || '');
  }, [user]);

  useEffect(() => {
    setTheme(settings.theme || 'light');
    setSelectedModel(settings.selectedModel);
    setPreferredLanguage(settings.preferredLanguage);
    setCitationStyle(settings.citationStyle);
    setLocale(settings.locale || 'en-GB');
    setTimezone(settings.timezone || 'UTC');
    setCurrency(settings.currency || 'USD');
    setUnitSystem(settings.unitSystem || 'metric');
    setDateFormat(settings.dateFormat || 'iso');
    setAnalyticsEnabled(Boolean(settings.privacy?.analyticsEnabled));
    setCrashDiagnosticsEnabled(Boolean(settings.privacy?.crashDiagnosticsEnabled));
  }, [settings]);

  useEffect(() => {
    if (!workspace) return;
    setWsName(workspace.name);
    setWsDesc(workspace.description);
    setWsType(workspace.workspaceType);
    setWsOccupation(workspace.occupation);
    setWsRegion(workspace.region);
    setWsDepartment(workspace.department);
    setWsRetentionDays(workspace.retentionDays);

    apiRequest<{ members: WorkspaceMemberRecord[] }>(`/api/workspaces/${workspace.id}/members`)
      .then((res) => setMembers(res.members))
      .catch(() => setMembers([]));

    if (workspace.memberRole === 'owner' || workspace.memberRole === 'admin') {
      apiRequest<{ events: AuditEventRecord[] }>(`/api/workspaces/${workspace.id}/audit-events`)
        .then((res) => setAuditEvents(res.events))
        .catch(() => setAuditEvents([]));
    } else {
      setAuditEvents([]);
    }
  }, [workspace]);

  const handleThemeSelect = async (nextTheme: ThemeMode) => {
    setTheme(nextTheme);
    try {
      const updated = await apiRequest<UserSettings>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({ theme: nextTheme }),
      });
      onUpdated(user, updated);
    } catch {
      // already updated visually
    }
  };

  const handleDiscover = async () => {
    setDiscoverNote('Checking available Gemini models…');
    try {
      const res = await apiRequest<{ connected: boolean; models: ModelInfo[]; note: string }>(
        '/api/models/discover'
      );
      setModels(res.models);
      setDiscoverNote(res.note);
    } catch (err) {
      setDiscoverNote(err instanceof Error ? err.message : 'Unable to discover models.');
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/models/test', {
        method: 'POST',
        body: JSON.stringify({ model: selectedModel }),
      });
      setTestResult({ ok: res.ok, message: res.message });
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Connection test failed.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveNote(null);
    setSaveError(null);
    try {
      const [profRes, setRes] = await Promise.all([
        apiRequest<{ user: UserPublic }>('/api/auth/profile', {
          method: 'PATCH',
          body: JSON.stringify({ fullName, occupation, organization, preferredLanguage }),
        }),
        apiRequest<UserSettings>('/api/settings', {
          method: 'PATCH',
          body: JSON.stringify({
            selectedModel,
            preferredLanguage,
            citationStyle,
            theme,
            locale,
            timezone,
            currency,
            unitSystem,
            dateFormat,
            privacy: { analyticsEnabled, crashDiagnosticsEnabled },
          }),
        }),
      ]);
      onUpdated(profRes.user, setRes);
      setSaveNote('Account and language preferences saved.');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspace || !isWorkspaceAdmin) return;
    setWsSaving(true);
    setWsNote(null);
    try {
      const res = await apiRequest<{ workspace: WorkspaceRecord }>(`/api/workspaces/${workspace.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: wsName,
          description: wsDesc,
          workspaceType: wsType,
          occupation: wsOccupation,
          region: wsRegion,
          department: wsDepartment,
          retentionDays: Number(wsRetentionDays) || 0,
        }),
      });
      onWorkspaceUpdated(res.workspace);
      setWsNote('Workspace settings updated.');
    } catch (err) {
      setWsNote(err instanceof Error ? err.message : 'Could not update workspace.');
    } finally {
      setWsSaving(false);
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspace || !isWorkspaceAdmin) return;
    setMemberNote(null);
    try {
      const res = await apiRequest<{ member: WorkspaceMemberRecord }>(
        `/api/workspaces/${workspace.id}/members`,
        {
          method: 'POST',
          body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole }),
        }
      );
      setMembers((prev) => [...prev.filter((m) => m.userId !== res.member.userId), res.member]);
      setInviteEmail('');
      setMemberNote(`Added ${res.member.email} as ${res.member.role}.`);
    } catch (err) {
      setMemberNote(err instanceof Error ? err.message : 'Could not add member.');
    }
  };

  const handleRemoveMember = async (targetUserId: string) => {
    if (!workspace || !isWorkspaceAdmin) return;
    setMemberNote(null);
    try {
      await apiRequest(`/api/workspaces/${workspace.id}/members/${targetUserId}`, { method: 'DELETE' });
      setMembers((prev) => prev.filter((m) => m.userId !== targetUserId));
      setMemberNote('Member removed from workspace.');
    } catch (err) {
      setMemberNote(err instanceof Error ? err.message : 'Could not remove member.');
    }
  };

  const handleExportAccountData = async () => {
    setExportingData(true);
    setExportNote(null);
    try {
      const token = getSessionToken();
      const res = await fetch('/api/auth/export', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`Export failed (${res.status}).`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'knowlix-ai-account-export.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setExportNote('Downloaded your portable JSON data export (passwords excluded).');
    } catch (err) {
      setExportNote(err instanceof Error ? err.message : 'Could not export account data.');
    } finally {
      setExportingData(false);
    }
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeletingAccount(true);
    setDeleteError(null);
    try {
      await apiRequest('/api/auth/account', {
        method: 'DELETE',
        body: JSON.stringify({ confirmation: deleteText }),
      });
      onAccountDeleted();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not delete account.');
      setDeletingAccount(false);
    }
  };

  const inputCls = 'w-full glass-input rounded-2xl px-4 py-2.5 text-[13.5px]';
  const cardCls = 'glass-panel rounded-[26px] p-6 space-y-4';

  return (
    <div className="flex-1 overflow-y-auto pane-scroll p-5 sm:p-6 lg:p-8 max-w-[960px] w-full mx-auto space-y-6">
      <div className="glass-panel rounded-[26px] p-6">
        <h1 className="font-display text-[26px] font-bold text-[#26334A] dark:text-[#F4F6FF]">
          Account &amp; Language Settings
        </h1>
        <p className="mt-1 text-[14px] text-[#52607A] dark:text-[#A9B5D6]">
          Customize your pastel glass theme, profile, language, regional formatting, AI model choice, workspace roles, and privacy controls.
        </p>
      </div>

      {/* Environment Status (No API key input boxes) */}
      <section className={cardCls}>
        <div className="flex items-center gap-2 font-semibold text-[14.5px] text-[#26334A] dark:text-[#F4F6FF]">
          <ShieldCheck className="h-4 w-4 text-[#536DFE] dark:text-[#85DDD5]" />
          Environment Status
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13.5px]">
          <div className="glass-sub rounded-2xl px-4 py-3">
            <span className="text-[#52607A] dark:text-[#A9B5D6]">Database &amp; Storage:</span>{' '}
            <strong className="text-[#26334A] dark:text-white">
              {capabilities?.storageMode === 'supabase' ? 'Supabase Connected' : 'Local Server Storage'}
            </strong>
          </div>
          <div className="glass-sub rounded-2xl px-4 py-3">
            <span className="text-[#52607A] dark:text-[#A9B5D6]">Gemini AI Service:</span>{' '}
            <strong className={capabilities?.geminiConfigured ? 'text-[#0F766E] dark:text-[#85DDD5]' : 'text-[#B45309] dark:text-[#FCD34D]'}>
              {capabilities?.geminiConfigured ? 'Configured on Server' : 'Not Configured Yet'}
            </strong>
          </div>
        </div>
        <p className="text-[12.5px] text-[#52607A] dark:text-[#A9B5D6] leading-relaxed">
          API keys stay strictly in your hosting environment (<span className="font-mono">GEMINI_API_KEY</span>, <span className="font-mono">NEXT_PUBLIC_SUPABASE_URL</span>, <span className="font-mono">NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</span>, <span className="font-mono">SUPABASE_SECRET_KEY</span>). See <span className="font-mono">BEGINNER.md</span>.
        </p>
      </section>

      {/* Appearance Theme Switcher */}
      <section className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-[18px] font-bold text-[#26334A] dark:text-[#F4F6FF]">Appearance Theme</h2>
            <p className="text-[13px] text-[#52607A] dark:text-[#A9B5D6]">
              Default is the airy pastel glassmorphism theme. Switch to Dark Twilight anytime.
            </p>
          </div>
          <div className="inline-flex items-center gap-1 glass-sub rounded-full p-1">
            {([
              ['light', 'Pastel Light', Sun],
              ['dark', 'Dark Twilight', Moon],
              ['system', 'System', Monitor],
            ] as const).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => handleThemeSelect(id)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold whitespace-nowrap cursor-pointer transition-all ${
                  theme === id ? 'btn-electric' : 'text-[#46556F] dark:text-[#BAC5E2]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <form onSubmit={handleSaveSettings} className="space-y-6">
        <section className={cardCls}>
          <h2 className="font-display text-[18px] font-bold text-[#26334A] dark:text-[#F4F6FF]">Profile &amp; Language</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="stFullName" className="block text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1">Full Name</label>
              <input id="stFullName" type="text" required value={fullName} onChange={(e) => setFullName(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label htmlFor="stEmail" className="block text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1">Account Email</label>
              <input id="stEmail" type="email" value={user.email} disabled className={`${inputCls} opacity-70 cursor-not-allowed`} />
            </div>
            <div>
              <label htmlFor="stOcc" className="block text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1">Primary Occupation</label>
              <select id="stOcc" value={occupation} onChange={(e) => setOccupation(e.target.value as OccupationDomain)} className={inputCls}>
                {OCCUPATION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value} className="bg-white text-[#26334A]">{opt.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="stOrg" className="block text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1">Organization / Team</label>
              <input id="stOrg" type="text" value={organization} onChange={(e) => setOrganization(e.target.value)} placeholder="Optional" className={inputCls} />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 pt-1">
            <div>
              <span className="block text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1.5">Default Answer Language</span>
              <div className="inline-flex items-center gap-1 glass-sub rounded-full p-1">
                {([
                  ['en', 'English'],
                  ['hi', 'हिन्दी'],
                  ['hinglish', 'Hinglish'],
                ] as Array<[LanguageCode, string]>).map(([code, label]) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setPreferredLanguage(code)}
                    className={`px-3.5 py-1.5 text-[12.5px] font-semibold rounded-full whitespace-nowrap cursor-pointer ${
                      preferredLanguage === code ? 'btn-electric' : 'text-[#46556F] dark:text-[#BAC5E2]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="stCitStyle" className="block text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1.5">Citation Display</label>
              <select id="stCitStyle" value={citationStyle} onChange={(e) => setCitationStyle(e.target.value as 'inline-compact' | 'footnote')} className={`${inputCls} w-auto`}>
                <option value="inline-compact" className="bg-white text-[#26334A]">Inline compact ([1])</option>
                <option value="footnote" className="bg-white text-[#26334A]">Expanded reference notes</option>
              </select>
            </div>
          </div>
        </section>

        <section className={cardCls}>
          <div className="flex items-center gap-2">
            <Globe2 className="h-4 w-4 text-[#536DFE] dark:text-[#85DDD5]" />
            <h2 className="font-display text-[18px] font-bold text-[#26334A] dark:text-[#F4F6FF]">Regional &amp; Formatting Preferences</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label htmlFor="stLocale" className="block text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1">Locale</label>
              <select id="stLocale" value={locale} onChange={(e) => setLocale(e.target.value)} className={inputCls}>
                {LOCALE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value} className="bg-white text-[#26334A]">{opt.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="stTz" className="block text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1">Timezone</label>
              <select id="stTz" value={timezone} onChange={(e) => setTimezone(e.target.value)} className={inputCls}>
                {TIMEZONE_OPTIONS.map((tz) => (
                  <option key={tz} value={tz} className="bg-white text-[#26334A]">{tz}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="stCurr" className="block text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1">Default Currency</label>
              <select id="stCurr" value={currency} onChange={(e) => setCurrency(e.target.value)} className={inputCls}>
                {CURRENCY_OPTIONS.map((cur) => (
                  <option key={cur} value={cur} className="bg-white text-[#26334A]">{cur}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="stUnits" className="block text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1">Unit System</label>
              <select id="stUnits" value={unitSystem} onChange={(e) => setUnitSystem(e.target.value as 'metric' | 'imperial')} className={inputCls}>
                <option value="metric" className="bg-white text-[#26334A]">Metric (SI: °C, kg, bar, m)</option>
                <option value="imperial" className="bg-white text-[#26334A]">Imperial (°F, lb, psi, ft)</option>
              </select>
            </div>
            <div>
              <label htmlFor="stDateFmt" className="block text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] mb-1">Date Format</label>
              <select id="stDateFmt" value={dateFormat} onChange={(e) => setDateFormat(e.target.value as 'iso' | 'locale')} className={inputCls}>
                <option value="iso" className="bg-white text-[#26334A]">ISO (YYYY-MM-DD)</option>
                <option value="locale" className="bg-white text-[#26334A]">Localized (25 Dec 2026)</option>
              </select>
            </div>
          </div>
        </section>

        <section className={cardCls}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-[18px] font-bold text-[#26334A] dark:text-[#F4F6FF]">AI Model Selection</h2>
              <p className="text-[12.5px] text-[#52607A] dark:text-[#A9B5D6]">
                Embeddings: {capabilities?.embeddingModel || 'gemini-embedding-2'} ({capabilities?.embeddingVersion || 'v1-768d'})
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={handleDiscover} className="glass-sub inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] cursor-pointer whitespace-nowrap">
                <RefreshCw className="h-3.5 w-3.5" />
                Discover Models
              </button>
              <button type="button" disabled={testing} onClick={handleTest} className="btn-electric inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap">
                {testing ? 'Testing…' : 'Test Connection'}
              </button>
            </div>
          </div>
          <select id="modelSelect" value={selectedModel} onChange={(e) => setSelectedModel(e.target.value)} className={inputCls}>
            {(models.length > 0
              ? models
              : [
                  { id: 'gemini-helium', label: 'Gemini Helium (Recommended)', tier: 'standard', description: '' },
                  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Fast)', tier: 'light', description: '' },
                  { id: 'gemini-4-neon', label: 'Gemini 4 Neon (Paid tier)', tier: 'paid', description: '' },
                ]
            ).map((m) => (
              <option key={m.id} value={m.id} className="bg-white text-[#26334A]">{m.label}</option>
            ))}
          </select>
          {discoverNote && <p className="text-[12.5px] text-[#52607A] dark:text-[#A9B5D6]">{discoverNote}</p>}
          {testResult && (
            <div role="status" className={`rounded-2xl border px-4 py-2.5 text-[13px] ${testResult.ok ? 'border-[#85DDD5] bg-[#F0FDFA]/90 dark:bg-[#0C2625]/80 text-[#0F766E] dark:text-[#85DDD5]' : 'border-[#FCA5A5] bg-[#FEF2F2]/90 dark:bg-[#2B1214]/80 text-[#991B1B] dark:text-[#FECACA]'}`}>
              {testResult.message}
            </div>
          )}
        </section>

        <section className={cardCls}>
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[#536DFE] dark:text-[#85DDD5]" />
            <h2 className="font-display text-[18px] font-bold text-[#26334A] dark:text-[#F4F6FF]">Privacy &amp; Responsible Use</h2>
          </div>
          <div className="space-y-2.5 text-[13.5px] text-[#46556F] dark:text-[#DCE2F6]">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input type="checkbox" checked={analyticsEnabled} onChange={(e) => setAnalyticsEnabled(e.target.checked)} className="mt-1 accent-[#536DFE]" />
              <span>Allow optional anonymous usage analytics (off by default — never includes document text or prompts).</span>
            </label>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input type="checkbox" checked={crashDiagnosticsEnabled} onChange={(e) => setCrashDiagnosticsEnabled(e.target.checked)} className="mt-1 accent-[#536DFE]" />
              <span>Allow optional error diagnostics to help troubleshoot service outages.</span>
            </label>
          </div>
          <p className="text-[12.5px] leading-relaxed text-[#52607A] dark:text-[#A9B5D6]">
            Knowlix AI does not replace licensed professionals or claim third-party regulatory certifications. Operator contact:{' '}
            <span className="font-mono text-[#26334A] dark:text-white">{capabilities?.operatorContact || 'support@knowlix.example'}</span>
          </p>
        </section>

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={saving} className="btn-electric inline-flex items-center gap-1.5 rounded-full px-6 py-2.5 text-[13.5px] font-semibold disabled:opacity-55 cursor-pointer">
            <Check className="h-4 w-4" />
            {saving ? 'Saving…' : 'Save Preferences'}
          </button>
          {saveNote && <span className="text-[13px] font-medium text-[#0F766E] dark:text-[#85DDD5]">{saveNote}</span>}
          {saveError && <span className="text-[13px] text-[#DC2626] dark:text-[#F87171]">{saveError}</span>}
        </div>
      </form>

      {workspace && (
        <section className={cardCls}>
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/55 dark:border-white/10">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-[#536DFE] dark:text-[#85DDD5]" />
              <h2 className="font-display text-[18px] font-bold text-[#26334A] dark:text-[#F4F6FF]">Active Workspace: {workspace.name}</h2>
            </div>
            <span className="text-[12px] font-semibold capitalize text-[#536DFE] dark:text-[#85DDD5]">Role: {workspace.memberRole}</span>
          </div>

          {isWorkspaceAdmin && (
            <form onSubmit={handleSaveWorkspace} className="space-y-4 pb-4 border-b border-white/55 dark:border-white/10">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input type="text" required value={wsName} onChange={(e) => setWsName(e.target.value)} placeholder="Workspace Name" className={inputCls} />
                <select value={wsType} onChange={(e) => setWsType(e.target.value as WorkspaceType)} className={inputCls}>
                  <option value="personal" className="bg-white text-[#26334A]">Personal</option>
                  <option value="team" className="bg-white text-[#26334A]">Team</option>
                  <option value="organization" className="bg-white text-[#26334A]">Organization</option>
                </select>
                <select value={wsOccupation} onChange={(e) => setWsOccupation(e.target.value as OccupationDomain)} className={inputCls}>
                  {OCCUPATION_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value} className="bg-white text-[#26334A]">{opt.label}</option>
                  ))}
                </select>
                <input type="text" value={wsRegion} onChange={(e) => setWsRegion(e.target.value)} placeholder="Region" className={inputCls} />
                <input type="text" value={wsDepartment} onChange={(e) => setWsDepartment(e.target.value)} placeholder="Department (optional)" className={inputCls} />
                <input type="number" min={0} max={3650} value={wsRetentionDays} onChange={(e) => setWsRetentionDays(Number(e.target.value))} placeholder="Retention days" className={inputCls} />
              </div>
              <input type="text" value={wsDesc} onChange={(e) => setWsDesc(e.target.value)} placeholder="Description" className={inputCls} />
              <div className="flex items-center gap-3">
                <button type="submit" disabled={wsSaving} className="btn-electric rounded-full px-5 py-2 text-[12.5px] font-semibold cursor-pointer disabled:opacity-50">
                  {wsSaving ? 'Saving…' : 'Update Workspace'}
                </button>
                {wsNote && <span className="text-[12.5px] text-[#0F766E] dark:text-[#85DDD5]">{wsNote}</span>}
              </div>
            </form>
          )}

          <div className="space-y-3">
            <h3 className="text-[14px] font-semibold text-[#26334A] dark:text-[#F4F6FF]">Workspace Members</h3>
            <div className="space-y-2">
              {members.map((m) => (
                <div key={m.userId} className="glass-sub rounded-2xl flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#26334A] dark:text-[#F4F6FF] truncate">{m.fullName}</p>
                    <p className="text-[12px] text-[#52607A] dark:text-[#A9B5D6] truncate">{m.email}</p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="capitalize text-[12px] font-semibold text-[#536DFE] dark:text-[#85DDD5]">{m.role}</span>
                    {isWorkspaceAdmin && m.role !== 'owner' && m.userId !== user.id && (
                      <button type="button" onClick={() => handleRemoveMember(m.userId)} aria-label={`Remove ${m.email}`} className="text-[#DC2626] dark:text-[#F87171] hover:opacity-75 cursor-pointer">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            {isWorkspaceAdmin && (
              <form onSubmit={handleInviteMember} className="flex flex-wrap items-center gap-2 pt-1">
                <input type="email" required value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="Registered user email" className="flex-1 min-w-[200px] glass-input rounded-2xl px-4 py-2 text-[13px]" />
                <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value as Exclude<WorkspaceRole, 'owner'>)} className="glass-input rounded-2xl px-3.5 py-2 text-[13px]">
                  <option value="editor" className="bg-white text-[#26334A]">Editor</option>
                  <option value="viewer" className="bg-white text-[#26334A]">Viewer (read-only)</option>
                  <option value="admin" className="bg-white text-[#26334A]">Admin</option>
                </select>
                <button type="submit" className="btn-electric inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold cursor-pointer whitespace-nowrap">
                  <UserPlus className="h-3.5 w-3.5" />
                  Add Member
                </button>
              </form>
            )}
            {memberNote && <p className="text-[12.5px] text-[#0F766E] dark:text-[#85DDD5]">{memberNote}</p>}
          </div>

          {isWorkspaceAdmin && auditEvents.length > 0 && (
            <div className="space-y-2 pt-4 border-t border-white/55 dark:border-white/10">
              <h3 className="text-[14px] font-semibold text-[#26334A] dark:text-[#F4F6FF]">Recent Activity Log</h3>
              <div className="max-h-[190px] overflow-y-auto space-y-1.5 text-[12.5px]">
                {auditEvents.map((ev) => (
                  <div key={ev.id} className="glass-sub rounded-xl flex items-center justify-between gap-3 px-3.5 py-2">
                    <span className="font-medium text-[#26334A] dark:text-[#EEF2FF] truncate">{ev.summary}</span>
                    <span className="font-mono text-[11px] text-[#52607A] dark:text-[#A9B5D6] shrink-0 tabular-nums">{ev.createdAt.slice(0, 10)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className={cardCls}>
          <h2 className="font-display text-[17px] font-bold text-[#26334A] dark:text-[#F4F6FF]">Export Account Data</h2>
          <p className="text-[13px] leading-relaxed text-[#52607A] dark:text-[#A9B5D6]">
            Download a portable JSON archive of your profile, settings, owned workspaces, chats, and reports (passwords excluded).
          </p>
          <button type="button" disabled={exportingData} onClick={handleExportAccountData} className="glass-sub inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold text-[#26334A] dark:text-[#EEF2FF] disabled:opacity-50 cursor-pointer">
            <Download className="h-3.5 w-3.5" />
            {exportingData ? 'Preparing…' : 'Download Data Archive'}
          </button>
          {exportNote && <p className="text-[12.5px] text-[#0F766E] dark:text-[#85DDD5]">{exportNote}</p>}
        </div>

        <form onSubmit={handleDeleteAccount} className="glass-panel rounded-[26px] border border-[#FCA5A5] bg-[#FEF2F2]/75 dark:bg-[#2B1214]/55 p-6 space-y-3">
          <h2 className="font-display text-[17px] font-bold text-[#991B1B] dark:text-[#FECACA]">Delete Account</h2>
          <p className="text-[13px] leading-relaxed text-[#7F1D1D] dark:text-[#FCA5A5]">
            Permanently removes your account, owned workspaces, uploaded files, derived chunks, chats, and reports. Type <strong>DELETE</strong> to confirm.
          </p>
          <input type="text" value={deleteText} onChange={(e) => setDeleteText(e.target.value)} placeholder="Type DELETE" className="w-full glass-input rounded-2xl px-4 py-2 text-[13px]" />
          {deleteError && <p className="text-[12.5px] text-[#DC2626] dark:text-[#F87171]">{deleteError}</p>}
          <button type="submit" disabled={deletingAccount || deleteText.trim().toUpperCase() !== 'DELETE'} className="inline-flex items-center gap-1.5 rounded-full bg-[#DC2626] px-5 py-2 text-[13px] font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-45 cursor-pointer">
            <Trash2 className="h-3.5 w-3.5" />
            {deletingAccount ? 'Deleting…' : 'Permanently Delete Account'}
          </button>
        </form>
      </section>
    </div>
  );
};
