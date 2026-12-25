import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bookmark,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  CreditCard,
  FileDown,
  FolderOpen,
  History,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquarePlus,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightOpen,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  ByokCredentialStatus,
  ChatMessage,
  ChatThread,
  CitationItem,
  CollectionRecord,
  DashboardSummary,
  JobRecord,
  LanguageCode,
  OccupationDomain,
  ReportRecord,
  SavedAnswer,
  SavedPrompt,
  SourceRecord,
  SystemCapabilities,
  ThemeMode,
  UserPublic,
  UserSettings,
  WebsiteSource,
  WorkspaceRecord,
  WorkspaceTemplate,
  WorkspaceType,
} from '../shared/types.ts';
import { AiOrb } from './components/AiOrb.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { KnowledgeBaseView } from './components/KnowledgeBaseView.tsx';
import { KnowlixLogo } from './components/KnowlixLogo.tsx';
import { MarkdownBody } from './components/MarkdownBody.tsx';
import { ProjectsView } from './components/ProjectsView.tsx';
import { ReportsAndToolsView } from './components/ReportsAndToolsView.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { SourceViewer } from './components/SourceViewer.tsx';
import { SubscriptionUsageView } from './components/SubscriptionUsageView.tsx';
import { WorkspacesView } from './components/WorkspacesView.tsx';
import { ApiError, OCCUPATION_OPTIONS, apiRequest, occupationLabel, setSessionToken } from './lib/api.ts';

type NavView =
  | 'dashboard'
  | 'chat'
  | 'knowledge'
  | 'workspaces'
  | 'projects'
  | 'history'
  | 'tools'
  | 'usage'
  | 'settings';

const NAV_ITEMS: Array<{ id: NavView; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'chat', label: 'AI Assistant', icon: MessageSquarePlus },
  { id: 'knowledge', label: 'Knowledge Base', icon: BookOpen },
  { id: 'workspaces', label: 'My Workspaces', icon: Layers },
  { id: 'projects', label: 'My Projects', icon: FolderOpen },
  { id: 'history', label: 'Chat History', icon: History },
  { id: 'tools', label: 'AI Tools', icon: Wrench },
  { id: 'usage', label: 'Subscription & Usage', icon: CreditCard },
  { id: 'settings', label: 'Account Settings', icon: Settings },
];

const VIEW_TITLES: Record<NavView, string> = {
  dashboard: 'Dashboard',
  chat: 'AI Assistant',
  knowledge: 'Knowledge Base',
  workspaces: 'My Workspaces',
  projects: 'My Projects',
  history: 'Chat History',
  tools: 'AI Tools',
  usage: 'Subscription & Usage',
  settings: 'Account Settings',
};

export default function App() {
  const [capabilities, setCapabilities] = useState<SystemCapabilities | null>(null);
  const [byokStatus, setByokStatus] = useState<ByokCredentialStatus | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [user, setUser] = useState<UserPublic | null>(null);
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [workspaces, setWorkspaces] = useState<WorkspaceRecord[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>('');
  const [activeView, setActiveView] = useState<NavView>('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('knowlix_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [collapsedTooltip, setCollapsedTooltip] = useState<{
    label: string;
    top: number;
    left: number;
  } | null>(null);

  // Create Workspace modal state
  const [showNewWsModal, setShowNewWsModal] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [newWsDesc, setNewWsDesc] = useState('');
  const [newWsType, setNewWsType] = useState<WorkspaceType>('personal');
  const [newWsOccupation, setNewWsOccupation] = useState<OccupationDomain>('general');
  const [newWsRegion, setNewWsRegion] = useState('Global');
  const [newWsDept, setNewWsDept] = useState('');
  const [wsCreateError, setWsCreateError] = useState<string | null>(null);

  // Workspace Data
  const [dashboard, setDashboard] = useState<DashboardSummary | null>(null);
  const [sources, setSources] = useState<SourceRecord[]>([]);
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [collections, setCollections] = useState<CollectionRecord[]>([]);
  const [websites, setWebsites] = useState<WebsiteSource[]>([]);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [threadSearch, setThreadSearch] = useState('');
  const [activeThreadId, setActiveThreadId] = useState<string>('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [savedAnswers, setSavedAnswers] = useState<SavedAnswer[]>([]);
  const [savedPrompts, setSavedPrompts] = useState<SavedPrompt[]>([]);
  const [templates, setTemplates] = useState<WorkspaceTemplate[]>([]);
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([]);

  // Chat Composer & UI Controls
  const [question, setQuestion] = useState('');
  const [answerMode, setAnswerMode] = useState<'gemini' | 'local_search'>('gemini');
  const [scopeMode, setScopeMode] = useState<'selected_sources' | 'whole_workspace'>('selected_sources');
  const [scopedSourceIds, setScopedSourceIds] = useState<string[] | undefined>(undefined);
  const [language, setLanguage] = useState<LanguageCode>('en');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatErrorCode, setChatErrorCode] = useState<string | null>(null);
  const [exportingThreadPdf, setExportingThreadPdf] = useState(false);
  const [exportNotice, setExportNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showNotesForId, setShowNotesForId] = useState<string | null>(null);
  const [saveDialogMsg, setSaveDialogMsg] = useState<ChatMessage | null>(null);
  const [saveTitle, setSaveTitle] = useState('');
  const [saveShare, setSaveShare] = useState(false);
  const [promptPickerOpen, setPromptPickerOpen] = useState(false);

  // Source Viewer Drawer
  const [viewerSourceId, setViewerSourceId] = useState<string | null>(null);
  const [activeCitation, setActiveCitation] = useState<CitationItem | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);

  const promptPickerRef = useRef<HTMLDivElement | null>(null);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const animatedMessageIdsRef = useRef<Set<string>>(new Set());
  const prevThreadIdRef = useRef<string>('');
  const prevMsgCountRef = useRef<number>(0);
  const threadSearchRef = useRef<string>('');
  threadSearchRef.current = threadSearch;

  const toggleDesktopSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      setCollapsedTooltip(null);
      try {
        window.localStorage.setItem('knowlix_sidebar_collapsed', String(next));
      } catch {
        // ignore storage errors in restricted iframes
      }
      return next;
    });
  }, []);

  const showCollapsedTooltip = useCallback(
    (e: React.MouseEvent<HTMLElement> | React.FocusEvent<HTMLElement>, label: string) => {
      if (!sidebarCollapsed) return;
      const rect = e.currentTarget.getBoundingClientRect();
      setCollapsedTooltip({
        label,
        top: rect.top + rect.height / 2,
        left: rect.right + 12,
      });
    },
    [sidebarCollapsed]
  );

  const hideCollapsedTooltip = useCallback(() => {
    setCollapsedTooltip(null);
  }, []);

  // Close mobile/tablet drawer with Escape key
  useEffect(() => {
    if (!sidebarOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sidebarOpen]);

  // Close quick prompt picker on outside click or Escape
  useEffect(() => {
    if (!promptPickerOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (promptPickerRef.current && !promptPickerRef.current.contains(e.target as Node)) {
        setPromptPickerOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPromptPickerOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [promptPickerOpen]);

  // Clear tooltip when viewport shrinks below desktop breakpoint or sidebar expands
  useEffect(() => {
    if (!sidebarCollapsed) setCollapsedTooltip(null);
  }, [sidebarCollapsed]);

  // Sync light/dark/system theme (default pastel glassmorphism light!)
  useEffect(() => {
    const mode: ThemeMode = settings?.theme || 'light';
    const root = document.documentElement;
    const apply = (isDark: boolean) => {
      root.classList.toggle('dark', isDark);
    };
    if (mode === 'dark') {
      apply(true);
      return;
    }
    if (mode === 'light') {
      apply(false);
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    apply(mq.matches);
    const handler = (e: MediaQueryListEvent) => apply(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [settings?.theme]);

  useEffect(() => {
    apiRequest<SystemCapabilities>('/api/capabilities')
      .then((caps) => {
        setCapabilities(caps);
      })
      .catch(() => setCapabilities(null))
      .finally(() => setAuthChecked(true));
  }, []);

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) || null,
    [workspaces, activeWorkspaceId]
  );

  const canEdit = Boolean(
    activeWorkspace && ['owner', 'admin', 'editor'].includes(activeWorkspace.memberRole)
  );

  const readySources = useMemo(() => sources.filter((s) => s.status === 'ready'), [sources]);
  const selectedReadySources = useMemo(() => readySources.filter((s) => s.isSelected), [readySources]);
  const quickWorkflowTemplates = useMemo(() => {
    if (!activeWorkspace) return templates;
    return [...templates].sort((a, b) => {
      const aMatch = a.occupations.includes(activeWorkspace.occupation) ? 0 : a.occupations.includes('general') ? 1 : 2;
      const bMatch = b.occupations.includes(activeWorkspace.occupation) ? 0 : b.occupations.includes('general') ? 1 : 2;
      return aMatch - bMatch;
    });
  }, [templates, activeWorkspace]);

  const loadWorkspaces = useCallback(async (preferId?: string) => {
    const res = await apiRequest<{ workspaces: WorkspaceRecord[] }>('/api/workspaces');
    setWorkspaces(res.workspaces);
    if (res.workspaces.length > 0) {
      const target =
        preferId && res.workspaces.some((w) => w.id === preferId)
          ? preferId
          : res.workspaces[0].id;
      setActiveWorkspaceId(target);
    } else {
      setActiveWorkspaceId('');
    }
  }, []);

  const loadWorkspaceData = useCallback(async (workspaceId: string, searchQ?: string) => {
    if (!workspaceId) return;
    const effectiveQ = searchQ !== undefined ? searchQ : threadSearchRef.current;
    const [dashRes, srcRes, colRes, webRes, thrRes, saRes, spRes, tplRes, repRes] = await Promise.all([
      apiRequest<DashboardSummary>(`/api/workspaces/${workspaceId}/dashboard`).catch(() => null),
      apiRequest<{ sources: SourceRecord[]; jobs: JobRecord[] }>(`/api/workspaces/${workspaceId}/sources`),
      apiRequest<{ collections: CollectionRecord[] }>(`/api/workspaces/${workspaceId}/collections`),
      apiRequest<{ websites: WebsiteSource[] }>(`/api/workspaces/${workspaceId}/websites`),
      apiRequest<{ threads: ChatThread[] }>(
        `/api/workspaces/${workspaceId}/threads${effectiveQ ? `?q=${encodeURIComponent(effectiveQ)}` : ''}`
      ),
      apiRequest<{ savedAnswers: SavedAnswer[] }>(`/api/workspaces/${workspaceId}/saved-answers`),
      apiRequest<{ savedPrompts: SavedPrompt[] }>(`/api/workspaces/${workspaceId}/saved-prompts`),
      apiRequest<{ templates: WorkspaceTemplate[] }>('/api/templates'),
      apiRequest<{ reports: ReportRecord[] }>(`/api/workspaces/${workspaceId}/reports`),
    ]);
    setDashboard(dashRes);
    setSources(srcRes.sources);
    setJobs(srcRes.jobs);
    setCollections(colRes.collections);
    setWebsites(webRes.websites);
    setThreads(thrRes.threads);
    setSavedAnswers(saRes.savedAnswers);
    setSavedPrompts(spRes.savedPrompts);
    setTemplates(tplRes.templates);
    setReports(repRes.reports);
    setActiveThreadId((prev) =>
      prev && thrRes.threads.some((t) => t.id === prev) ? prev : thrRes.threads[0]?.id || ''
    );
  }, []);

  const loadThreadsOnly = useCallback(async (workspaceId: string, searchQ: string) => {
    if (!workspaceId) return;
    try {
      const thrRes = await apiRequest<{ threads: ChatThread[] }>(
        `/api/workspaces/${workspaceId}/threads${searchQ ? `?q=${encodeURIComponent(searchQ)}` : ''}`
      );
      setThreads(thrRes.threads);
    } catch {
      // keep existing thread list on transient search error
    }
  }, []);

  const loadByokStatus = useCallback(async () => {
    try {
      const res = await apiRequest<{ credential: ByokCredentialStatus }>('/api/settings/ai-provider');
      setByokStatus(res.credential);
    } catch {
      setByokStatus(null);
    }
  }, []);

  const loadSuggestions = useCallback(async (workspaceId: string, lang: LanguageCode) => {
    if (!workspaceId) return;
    try {
      const res = await apiRequest<{ questions: string[] }>(
        `/api/workspaces/${workspaceId}/suggestions?language=${lang}`
      );
      setSuggestions(res.questions);
    } catch {
      setSuggestions([]);
    }
  }, []);

  const loadMessages = useCallback(async (workspaceId: string, threadId: string) => {
    if (!workspaceId || !threadId) {
      setMessages([]);
      return;
    }
    try {
      const res = await apiRequest<{ thread: ChatThread; messages: ChatMessage[] }>(
        `/api/workspaces/${workspaceId}/threads/${threadId}/messages`
      );
      setMessages(res.messages);
      if (res.thread.scopeMode) setScopeMode(res.thread.scopeMode);
    } catch {
      setMessages([]);
    }
  }, []);

  // Load workspace data when user or active workspace changes (NOT on every search keystroke!)
  useEffect(() => {
    if (!user || !activeWorkspaceId) return;
    let cancelled = false;
    setLoadingWorkspace(true);
    loadWorkspaceData(activeWorkspaceId)
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingWorkspace(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user, activeWorkspaceId, loadWorkspaceData]);

  // Load BYOK status once per authenticated session
  useEffect(() => {
    if (!user) return;
    loadByokStatus().catch(() => {});
  }, [user, loadByokStatus]);

  // Load prompt suggestions when workspace or language changes
  useEffect(() => {
    if (!user || !activeWorkspaceId) return;
    loadSuggestions(activeWorkspaceId, language).catch(() => {});
  }, [user, activeWorkspaceId, language, loadSuggestions]);

  // Debounced thread search — fetches ONLY /threads?q=... instead of reloading the entire workspace
  const firstSearchMountRef = useRef(true);
  useEffect(() => {
    if (!user || !activeWorkspaceId) return;
    if (firstSearchMountRef.current) {
      firstSearchMountRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      loadThreadsOnly(activeWorkspaceId, threadSearch).catch(() => {});
    }, 250);
    return () => window.clearTimeout(timer);
  }, [user, activeWorkspaceId, threadSearch, loadThreadsOnly]);

  useEffect(() => {
    if (!user || !activeWorkspaceId || !activeThreadId) {
      setMessages([]);
      return;
    }
    loadMessages(activeWorkspaceId, activeThreadId).catch(() => {});
  }, [user, activeWorkspaceId, activeThreadId, loadMessages]);

  useEffect(() => {
    if (!user || !activeWorkspaceId) return;
    const hasPending = jobs.some((j) => j.status === 'queued' || j.status === 'running');
    if (!hasPending) return;
    const timer = window.setInterval(() => {
      apiRequest('/api/jobs/run', { method: 'POST' })
        .then(() => loadWorkspaceData(activeWorkspaceId))
        .catch(() => {});
    }, 3500);
    return () => window.clearInterval(timer);
  }, [jobs, user, activeWorkspaceId, loadWorkspaceData]);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el || activeView !== 'chat') return;
    const threadSwitched = prevThreadIdRef.current !== activeThreadId;
    const hasNewMessage = messages.length > prevMsgCountRef.current;
    prevThreadIdRef.current = activeThreadId;
    prevMsgCountRef.current = messages.length;

    const behavior: ScrollBehavior = threadSwitched ? 'auto' : hasNewMessage || sending ? 'smooth' : 'auto';
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, [messages, sending, activeView, activeThreadId]);

  const handleAuthenticated = async (u: UserPublic, s: UserSettings) => {
    setUser(u);
    // Keep pastel glassmorphism light as the initial aesthetic if unset or system default
    const nextSettings: UserSettings = { ...s, theme: s.theme || 'light' };
    setSettings(nextSettings);
    setLanguage(nextSettings.preferredLanguage || 'en');
    await loadWorkspaces();
    setActiveView('dashboard');
  };

  const handleSignOut = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // clear locally
    }
    setSessionToken(null);
    setUser(null);
    setSettings(null);
    setByokStatus(null);
    setWorkspaces([]);
    setActiveWorkspaceId('');
    setMessages([]);
    setViewerSourceId(null);
    setViewerOpen(false);
  };

  const handleToggleThemeQuick = async () => {
    const isCurrentlyDark = document.documentElement.classList.contains('dark');
    const next: ThemeMode = isCurrentlyDark ? 'light' : 'dark';
    if (!settings || !user) return;
    setSettings({ ...settings, theme: next });
    try {
      const updated = await apiRequest<UserSettings>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({ theme: next }),
      });
      setSettings(updated);
    } catch {
      // already toggled locally
    }
  };

  const handleChangeLanguageLive = async (nextLang: LanguageCode) => {
    setLanguage(nextLang);
    if (!settings) return;
    setSettings({ ...settings, preferredLanguage: nextLang });
    try {
      const updated = await apiRequest<UserSettings>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({ preferredLanguage: nextLang }),
      });
      setSettings(updated);
    } catch {
      // keep locally selected
    }
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    setWsCreateError(null);
    try {
      const res = await apiRequest<{ workspace: WorkspaceRecord }>('/api/workspaces', {
        method: 'POST',
        body: JSON.stringify({
          name: newWsName,
          description: newWsDesc,
          workspaceType: newWsType,
          occupation: newWsOccupation,
          region: newWsRegion,
          department: newWsDept,
        }),
      });
      setShowNewWsModal(false);
      setNewWsName('');
      setNewWsDesc('');
      setNewWsDept('');
      await loadWorkspaces(res.workspace.id);
      setActiveView('dashboard');
    } catch (err) {
      setWsCreateError(err instanceof Error ? err.message : 'Could not create workspace.');
    }
  };

  const handleNewChat = async (customSourceIds?: string[], customTitle?: string) => {
    if (!activeWorkspaceId) return;
    const res = await apiRequest<{ thread: ChatThread }>(`/api/workspaces/${activeWorkspaceId}/threads`, {
      method: 'POST',
      body: JSON.stringify({
        title: customTitle || 'New Chat',
        scopeMode: customSourceIds && customSourceIds.length > 0 ? 'selected_sources' : scopeMode,
        selectedSourceIds: customSourceIds,
      }),
    });
    setThreads((prev) => [res.thread, ...prev]);
    setActiveThreadId(res.thread.id);
    setScopedSourceIds(customSourceIds && customSourceIds.length > 0 ? customSourceIds : undefined);
    setMessages([]);
    setChatError(null);
    setChatErrorCode(null);
    setExportNotice(null);
    setActiveView('chat');
    setSidebarOpen(false);
  };

  const handleDeleteThread = async (threadId: string) => {
    if (!activeWorkspaceId) return;
    await apiRequest(`/api/workspaces/${activeWorkspaceId}/threads/${threadId}`, { method: 'DELETE' });
    setThreads((prev) => prev.filter((t) => t.id !== threadId));
    if (activeThreadId === threadId) {
      const next = threads.find((t) => t.id !== threadId);
      setActiveThreadId(next?.id || '');
      setMessages([]);
    }
  };

  const handleExportThreadPdf = async () => {
    if (!activeWorkspaceId || !activeThreadId || messages.length === 0 || exportingThreadPdf) return;
    setExportingThreadPdf(true);
    setExportNotice(null);
    try {
      const res = await apiRequest<{ report: ReportRecord; downloadUrl: string }>(
        `/api/workspaces/${activeWorkspaceId}/threads/${activeThreadId}/export-pdf`,
        { method: 'POST' }
      );
      const fileRes = await fetch(res.downloadUrl);
      if (!fileRes.ok) {
        throw new Error(`Could not download PDF (${fileRes.status}).`);
      }
      const blob = await fileRes.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = res.report.fileName || 'knowlix-thread-report.pdf';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
      setExportNotice({
        ok: true,
        message: `Exported PDF report (${res.report.citationCount} citation${res.report.citationCount === 1 ? '' : 's'}) and saved it under AI Tools.`,
      });
      await loadWorkspaceData(activeWorkspaceId, threadSearch);
    } catch (err) {
      setExportNotice({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to export conversation PDF.',
      });
    } finally {
      setExportingThreadPdf(false);
    }
  };

  const handleSendMessage = async (overrideText?: string, replaceMessageId?: string) => {
    const text = (overrideText ?? question).trim();
    if (!text || !activeWorkspaceId || sending) return;
    setSending(true);
    setChatError(null);
    setChatErrorCode(null);
    if (!overrideText) setQuestion('');

    try {
      let threadId = activeThreadId;
      if (!threadId) {
        const created = await apiRequest<{ thread: ChatThread }>(
          `/api/workspaces/${activeWorkspaceId}/threads`,
          {
            method: 'POST',
            body: JSON.stringify({ title: text.slice(0, 62), scopeMode }),
          }
        );
        threadId = created.thread.id;
        setThreads((prev) => [created.thread, ...prev]);
        setActiveThreadId(threadId);
      }

      const res = await apiRequest<{ userMessage: ChatMessage; assistantMessage: ChatMessage }>(
        `/api/workspaces/${activeWorkspaceId}/threads/${threadId}/messages`,
        {
          method: 'POST',
          body: JSON.stringify({
            question: text,
            mode: answerMode,
            scopeMode,
            selectedSourceIds: scopedSourceIds,
            language,
            replaceMessageId,
          }),
        }
      );

      if (replaceMessageId) {
        await loadMessages(activeWorkspaceId, threadId);
      } else {
        animatedMessageIdsRef.current.add(res.userMessage.id);
        animatedMessageIdsRef.current.add(res.assistantMessage.id);
        setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
      }
      await loadWorkspaceData(activeWorkspaceId, threadSearch);
      setActiveThreadId(threadId);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to send message.');
      if (err instanceof ApiError && err.data && typeof err.data === 'object' && 'code' in err.data) {
        const codeVal = (err.data as { code?: unknown }).code;
        setChatErrorCode(typeof codeVal === 'string' ? codeVal : null);
      }
      if (!overrideText) setQuestion(text);
    } finally {
      setSending(false);
    }
  };

  const handleQuickAskFromDashboard = async (prompt: string) => {
    await handleNewChat();
    setQuestion(prompt);
  };

  const handleOpenCitation = (citation: CitationItem) => {
    setActiveCitation(citation);
    setViewerSourceId(citation.sourceId);
    setViewerOpen(true);
  };

  const handleInspectSource = (sourceId: string) => {
    setActiveCitation(null);
    setViewerSourceId(sourceId);
    setViewerOpen(true);
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  const handleConfirmSaveAnswer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!saveDialogMsg || !activeWorkspaceId) return;
    const prevUserMsg = [...messages]
      .reverse()
      .find((m) => m.role === 'user' && m.createdAt <= saveDialogMsg.createdAt);

    await apiRequest(`/api/workspaces/${activeWorkspaceId}/saved-answers`, {
      method: 'POST',
      body: JSON.stringify({
        title: saveTitle.trim() || 'Saved Knowledge Answer',
        question: prevUserMsg?.content || '',
        answer: saveDialogMsg.content,
        messageId: saveDialogMsg.id,
        citations: saveDialogMsg.citations,
        sharedWithWorkspace: saveShare,
      }),
    });
    setSaveDialogMsg(null);
    setSaveTitle('');
    setSaveShare(false);
    await loadWorkspaceData(activeWorkspaceId, threadSearch);
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen knowlix-canvas flex items-center justify-center text-[#26334A] dark:text-[#EEF2FF] text-[14px] font-medium">
        Loading Knowlix AI…
      </div>
    );
  }

  if (!user || !settings) {
    return <AuthScreen capabilities={capabilities} onAuthenticated={handleAuthenticated} />;
  }

  return (
    <div className="h-screen w-screen overflow-hidden knowlix-canvas relative flex p-2 sm:p-3 lg:p-4 gap-3 lg:gap-4">
      <div className="knowlix-sparkles fixed inset-0" aria-hidden="true" />

      {/* Mobile/Tablet Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-[#18203B]/45 backdrop-blur-xs lg:hidden transition-opacity duration-200"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Floating Glass Sidebar — expanded full width or collapsed desktop icon rail, drawer on mobile/tablet */}
      <aside
        id="knowlix-sidebar"
        aria-label="Sidebar navigation"
        className={`fixed inset-y-2 left-2 z-40 flex w-[274px] shrink-0 flex-col glass-strong rounded-[28px] transition-[width,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] lg:static lg:inset-auto lg:translate-x-0 ${
          sidebarCollapsed ? 'lg:w-[76px]' : 'lg:w-[274px]'
        } ${sidebarOpen ? 'translate-x-0' : '-translate-x-[115%]'}`}
      >
        {/* Brand Header */}
        <div
          className={`flex items-center pt-5 pb-3 ${
            sidebarCollapsed ? 'lg:justify-center lg:px-2 px-5 justify-between' : 'justify-between px-5'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              setActiveView('dashboard');
              setSidebarOpen(false);
            }}
            onMouseEnter={(e) => showCollapsedTooltip(e, 'Knowlix AI — Dashboard')}
            onMouseLeave={hideCollapsedTooltip}
            onFocus={(e) => showCollapsedTooltip(e, 'Knowlix AI — Dashboard')}
            onBlur={hideCollapsedTooltip}
            aria-label="Knowlix AI Dashboard"
            title={sidebarCollapsed ? 'Knowlix AI' : undefined}
            className="flex items-center gap-2.5 min-w-0 cursor-pointer"
          >
            <KnowlixLogo size={32} />
            <span
              className={`font-display text-[18px] font-extrabold tracking-tight text-[#26334A] dark:text-[#F4F6FF] whitespace-nowrap transition-opacity duration-200 ${
                sidebarCollapsed ? 'lg:hidden' : ''
              }`}
            >
              Knowlix AI
            </span>
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
            title="Close Sidebar"
            className="lg:hidden rounded-full p-1.5 text-[#52607A] hover:bg-white/60 dark:hover:bg-white/10 cursor-pointer"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        </div>

        {/* Pill Search inside Sidebar (hidden when collapsed on desktop) */}
        <div className={`px-4 pb-3 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
          <div className="relative">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#64748B] dark:text-[#98A4C7]" />
            <input
              type="text"
              value={threadSearch}
              onChange={(e) => setThreadSearch(e.target.value)}
              placeholder="Search chats…"
              aria-label="Search chats"
              className="w-full glass-input rounded-full pl-9 pr-3 py-2 text-[12.5px]"
            />
          </div>
        </div>

        {/* Scrollable Pill Navigation + Chat History Links */}
        <div
          onScroll={hideCollapsedTooltip}
          className={`flex-1 min-h-0 overflow-y-auto pane-scroll space-y-4 pb-3 ${
            sidebarCollapsed ? 'lg:px-2.5 px-3.5' : 'px-3.5'
          }`}
        >
          <nav aria-label="Main navigation" className="space-y-1.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-label={item.label}
                  aria-current={active ? 'page' : undefined}
                  title={sidebarCollapsed ? item.label : undefined}
                  onMouseEnter={(e) => showCollapsedTooltip(e, item.label)}
                  onMouseLeave={hideCollapsedTooltip}
                  onFocus={(e) => showCollapsedTooltip(e, item.label)}
                  onBlur={hideCollapsedTooltip}
                  onClick={() => {
                    setActiveView(item.id);
                    setSidebarOpen(false);
                    setCollapsedTooltip(null);
                  }}
                  className={`w-full flex items-center rounded-full text-[13px] font-semibold transition-all duration-200 cursor-pointer whitespace-nowrap ${
                    sidebarCollapsed
                      ? 'lg:h-11 lg:w-11 lg:mx-auto lg:justify-center lg:px-0 gap-2.5 px-4 py-2.5'
                      : 'gap-2.5 px-4 py-2.5'
                  } ${
                    active
                      ? 'btn-electric'
                      : 'glass-sub text-[#26334A] dark:text-[#DCE2F6] hover:bg-white/85 dark:hover:bg-white/12'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className={sidebarCollapsed ? 'lg:hidden' : ''}>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Compact Chat History quick jump list (hidden when collapsed on desktop) */}
          <div className={`pt-1 space-y-1.5 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
            <div className="flex items-center justify-between px-2">
              <span className="text-[11.5px] font-bold text-[#46556F] dark:text-[#A9B5D6]">
                Chat History
              </span>
              <button
                type="button"
                onClick={() => handleNewChat()}
                className="text-[11.5px] font-semibold text-[#536DFE] dark:text-[#85DDD5] hover:underline cursor-pointer"
              >
                + New
              </button>
            </div>
            {threads.length === 0 ? (
              <p className="px-2 text-[12px] text-[#64748B] dark:text-[#8E9BBF]">No conversations yet.</p>
            ) : (
              threads.slice(0, 5).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setActiveThreadId(t.id);
                    setActiveView('chat');
                    setSidebarOpen(false);
                  }}
                  className="w-full flex items-center gap-2 rounded-2xl px-2.5 py-1.5 text-left text-[12.5px] text-[#46556F] dark:text-[#C5CCF0] hover:bg-white/60 dark:hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <ArrowUpRight className="h-3.5 w-3.5 text-[#536DFE] dark:text-[#85DDD5] shrink-0" />
                  <span className="truncate">{t.title}</span>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Bottom Glass User Menu Card (switches cleanly to compact icon stack on collapsed desktop) */}
        <div className={sidebarCollapsed ? 'lg:p-2.5 p-3' : 'p-3'}>
          {sidebarCollapsed && (
            <div className="hidden lg:flex flex-col items-center gap-2 glass-sub rounded-[22px] py-2.5 px-1.5">
              <button
                type="button"
                onClick={handleToggleThemeQuick}
                aria-label="Toggle light or dark theme"
                title="Switch Light / Dark theme"
                onMouseEnter={(e) => showCollapsedTooltip(e, 'Switch Theme')}
                onMouseLeave={hideCollapsedTooltip}
                onFocus={(e) => showCollapsedTooltip(e, 'Switch Theme')}
                onBlur={hideCollapsedTooltip}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/75 dark:bg-white/10 text-[#536DFE] dark:text-[#85DDD5] hover:scale-105 transition-transform cursor-pointer"
              >
                <Sun className="h-3.5 w-3.5 hidden dark:block" />
                <Moon className="h-3.5 w-3.5 block dark:hidden" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveView('settings');
                  setCollapsedTooltip(null);
                }}
                aria-label="Account Settings"
                title="Settings"
                onMouseEnter={(e) => showCollapsedTooltip(e, 'Settings')}
                onMouseLeave={hideCollapsedTooltip}
                onFocus={(e) => showCollapsedTooltip(e, 'Settings')}
                onBlur={hideCollapsedTooltip}
                className="flex h-9 w-9 items-center justify-center rounded-full text-[#46556F] dark:text-[#C5CCF0] hover:bg-white/70 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                <Settings className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                aria-label="Sign out"
                title="Sign out"
                onMouseEnter={(e) => showCollapsedTooltip(e, 'Sign out')}
                onMouseLeave={hideCollapsedTooltip}
                onFocus={(e) => showCollapsedTooltip(e, 'Sign out')}
                onBlur={hideCollapsedTooltip}
                className="flex h-9 w-9 items-center justify-center rounded-full text-[#DC2626] dark:text-[#F87171] hover:bg-[#FEF2F2]/80 dark:hover:bg-[#2B1214]/60 transition-colors cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div className={`glass-sub rounded-[22px] p-3 space-y-2.5 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-[13px] font-bold text-[#26334A] dark:text-white">{user.fullName}</p>
                <p className="truncate text-[11px] text-[#52607A] dark:text-[#A9B5D6]">{occupationLabel(user.occupation)}</p>
              </div>
              <button
                type="button"
                onClick={handleToggleThemeQuick}
                aria-label="Toggle light or dark theme"
                title="Switch Light / Dark theme"
                className="rounded-full p-2 bg-white/75 dark:bg-white/10 text-[#536DFE] dark:text-[#85DDD5] hover:scale-105 transition-transform cursor-pointer shrink-0"
              >
                <Sun className="h-3.5 w-3.5 hidden dark:block" />
                <Moon className="h-3.5 w-3.5 block dark:hidden" />
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/55 dark:border-white/10">
              <button
                type="button"
                onClick={() => {
                  setActiveView('settings');
                  setSidebarOpen(false);
                }}
                className="text-[12px] font-semibold text-[#46556F] dark:text-[#C5CCF0] hover:text-[#536DFE] cursor-pointer"
              >
                Settings
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#DC2626] dark:text-[#F87171] hover:opacity-80 cursor-pointer"
              >
                <LogOut className="h-3 w-3" />
                Sign out
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Unclipped Floating Tooltip for Collapsed Desktop Sidebar */}
      {sidebarCollapsed && collapsedTooltip && (
        <div
          role="tooltip"
          style={{ top: collapsedTooltip.top, left: collapsedTooltip.left }}
          className="hidden lg:block fixed -translate-y-1/2 z-50 pointer-events-none glass-strong rounded-full px-3 py-1.5 text-[12px] font-semibold text-[#26334A] dark:text-[#F4F6FF] whitespace-nowrap shadow-[0_12px_28px_-10px_rgba(38,51,74,0.3)]"
        >
          {collapsedTooltip.label}
        </div>
      )}

      {/* Main Content Shell */}
      <div className="relative z-10 flex-1 min-w-0 flex flex-col gap-3 lg:gap-4 overflow-hidden">
        {/* Floating Top Pill Bar */}
        <header className="glass-strong rounded-full px-3.5 lg:px-5 h-[58px] shrink-0 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            {/* Mobile / Tablet Off-Canvas Drawer Open Toggle (single control; drawer provides Close button) */}
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open Sidebar"
                aria-expanded={false}
                aria-controls="knowlix-sidebar"
                title="Open Sidebar"
                className="lg:hidden inline-flex h-9 w-9 items-center justify-center rounded-full glass-sub text-[#26334A] dark:text-white hover:bg-white/80 dark:hover:bg-white/15 transition-colors cursor-pointer shrink-0"
              >
                <Menu className="h-4 w-4 text-[#536DFE] dark:text-[#85DDD5]" />
              </button>
            )}

            {/* Desktop Expand / Collapse Toggle (single control on lg+ breakpoints) */}
            <button
              type="button"
              onClick={toggleDesktopSidebar}
              aria-label={sidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
              aria-expanded={!sidebarCollapsed}
              aria-controls="knowlix-sidebar"
              title={sidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
              className="hidden lg:inline-flex h-9 w-9 items-center justify-center rounded-full glass-sub text-[#26334A] dark:text-[#EEF2FF] hover:bg-white/85 dark:hover:bg-white/15 transition-all cursor-pointer shrink-0"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-4 w-4 text-[#536DFE] dark:text-[#85DDD5]" />
              ) : (
                <PanelLeftClose className="h-4 w-4 text-[#536DFE] dark:text-[#85DDD5]" />
              )}
            </button>

            <div className="flex items-center gap-2 min-w-0 text-[13.5px]">
              <select
                aria-label="Active workspace"
                value={activeWorkspaceId}
                onChange={(e) => {
                  setActiveWorkspaceId(e.target.value);
                  setScopedSourceIds(undefined);
                  setViewerSourceId(null);
                  setViewerOpen(false);
                }}
                className="glass-sub rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold text-[#26334A] dark:text-[#F4F6FF] max-w-[180px] sm:max-w-[240px] truncate cursor-pointer focus:outline-none"
              >
                {workspaces.map((w) => (
                  <option key={w.id} value={w.id} className="bg-white text-[#26334A]">
                    {w.name}
                  </option>
                ))}
              </select>
              <span className="hidden sm:inline text-[#9BA7C2]" aria-hidden="true">/</span>
              <span className="hidden sm:inline font-bold text-[#26334A] dark:text-white whitespace-nowrap">
                {VIEW_TITLES[activeView]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeWorkspace && activeView !== 'chat' && (
              <button
                type="button"
                onClick={() => handleNewChat()}
                className="btn-electric inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[12.5px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">New Chat</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleToggleThemeQuick}
              aria-label="Toggle theme"
              className="glass-sub inline-flex items-center justify-center h-9 w-9 rounded-full text-[#536DFE] dark:text-[#85DDD5] cursor-pointer shrink-0"
            >
              <Sun className="h-4 w-4 hidden dark:block" />
              <Moon className="h-4 w-4 block dark:hidden" />
            </button>
            <button
              type="button"
              onClick={() => setViewerOpen((v) => !v)}
              aria-label="Toggle source viewer"
              className="glass-sub inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold text-[#26334A] dark:text-[#EEF2FF] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <PanelRightOpen className="h-3.5 w-3.5 text-[#536DFE] dark:text-[#85DDD5]" />
              <span className="hidden md:inline">Sources</span>
            </button>
          </div>
        </header>

        {/* Active View + Floating Source Viewer */}
        <div className="flex-1 min-h-0 flex gap-3 lg:gap-4 overflow-hidden">
          <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
            {!activeWorkspace ? (
              <div className="flex-1 glass-panel rounded-[28px] flex flex-col items-center justify-center p-8 text-center">
                <AiOrb size="md" className="mb-5" />
                <h2 className="font-display text-[24px] font-bold text-[#26334A] dark:text-white">
                  Create your first workspace
                </h2>
                <p className="mt-2 text-[14px] text-[#52607A] dark:text-[#A9B5D6] max-w-md">
                  Organize documents by job role, department, project, or client with separate access controls.
                </p>
                <button
                  type="button"
                  onClick={() => setShowNewWsModal(true)}
                  className="btn-electric mt-5 inline-flex items-center gap-1.5 rounded-full px-5 py-2.5 text-[13.5px] font-semibold cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  Create Workspace
                </button>
              </div>
            ) : activeView === 'dashboard' ? (
              <DashboardView
                workspace={activeWorkspace}
                workspaces={workspaces}
                collections={collections}
                summary={dashboard}
                templates={templates}
                settings={settings}
                capabilities={capabilities}
                byokStatus={byokStatus}
                loading={loadingWorkspace}
                onQuickAsk={handleQuickAskFromDashboard}
                onNewChat={() => handleNewChat()}
                onOpenKnowledge={() => setActiveView('knowledge')}
                onOpenWorkspaces={() => setActiveView('workspaces')}
                onOpenProjects={() => setActiveView('projects')}
                onOpenTools={() => setActiveView('tools')}
                onOpenUsage={() => setActiveView('usage')}
                onOpenSettings={() => setActiveView('settings')}
                onSelectWorkspace={(id) => {
                  setActiveWorkspaceId(id);
                  setScopedSourceIds(undefined);
                }}
                onSelectThread={(threadId) => {
                  setActiveThreadId(threadId);
                  setActiveView('chat');
                }}
                onInspectSource={handleInspectSource}
                onChangeLanguage={handleChangeLanguageLive}
              />
            ) : activeView === 'knowledge' ? (
              <KnowledgeBaseView
                workspaceId={activeWorkspace.id}
                sources={sources}
                jobs={jobs}
                collections={collections}
                capabilities={capabilities}
                byokStatus={byokStatus}
                loading={loadingWorkspace}
                canEdit={canEdit}
                onRefresh={() => loadWorkspaceData(activeWorkspace.id)}
                onInspectSource={handleInspectSource}
                onOpenSettings={() => setActiveView('settings')}
              />
            ) : activeView === 'workspaces' ? (
              <WorkspacesView
                workspaces={workspaces}
                activeWorkspaceId={activeWorkspace.id}
                onSelectWorkspace={(id) => {
                  setActiveWorkspaceId(id);
                  setScopedSourceIds(undefined);
                }}
                onOpenNewModal={() => setShowNewWsModal(true)}
                onRefreshWorkspaces={() => loadWorkspaces(activeWorkspace.id)}
              />
            ) : activeView === 'projects' ? (
              <ProjectsView
                workspaceId={activeWorkspace.id}
                collections={collections}
                sources={sources}
                canEdit={canEdit}
                onRefresh={() => loadWorkspaceData(activeWorkspace.id, threadSearch)}
                onInspectSource={handleInspectSource}
                onChatWithProject={(ids, title) => handleNewChat(ids, `${title} Chat`)}
              />
            ) : activeView === 'tools' ? (
              <ReportsAndToolsView
                workspaceId={activeWorkspace.id}
                occupation={activeWorkspace.occupation}
                templates={templates}
                savedPrompts={savedPrompts}
                reports={reports}
                savedAnswers={savedAnswers}
                websites={websites}
                sources={sources}
                byokStatus={byokStatus}
                canEdit={canEdit}
                onRunTemplateInChat={(prompt) => {
                  setQuestion(prompt);
                  setActiveView('chat');
                }}
                onRefresh={() => loadWorkspaceData(activeWorkspace.id)}
                onOpenSettings={() => setActiveView('settings')}
              />
            ) : activeView === 'usage' ? (
              <SubscriptionUsageView
                workspace={activeWorkspace}
                summary={dashboard}
                settings={settings}
                capabilities={capabilities}
                byokStatus={byokStatus}
                onOpenSettings={() => setActiveView('settings')}
                onOpenKnowledge={() => setActiveView('knowledge')}
              />
            ) : activeView === 'settings' ? (
              <SettingsView
                user={user}
                settings={settings}
                workspace={activeWorkspace}
                capabilities={capabilities}
                onUpdated={(u, s) => {
                  setUser(u);
                  setSettings(s);
                  setLanguage(s.preferredLanguage);
                }}
                onWorkspaceUpdated={(ws) => {
                  setWorkspaces((prev) => prev.map((item) => (item.id === ws.id ? ws : item)));
                }}
                onAccountDeleted={handleSignOut}
                onByokStatusChanged={setByokStatus}
              />
            ) : activeView === 'history' ? (
              <div className="flex-1 overflow-y-auto pane-scroll p-5 sm:p-6 lg:p-8 max-w-[1080px] w-full mx-auto space-y-6">
                <div className="glass-panel rounded-[26px] p-6 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h1 className="font-display text-[26px] font-bold text-[#26334A] dark:text-[#F4F6FF]">
                      Chat History &amp; Saved Answers
                    </h1>
                    <p className="mt-1 text-[14px] text-[#52607A] dark:text-[#A9B5D6]">
                      Search past conversations or revisit bookmarked answers inside {activeWorkspace.name}.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleNewChat()}
                    className="btn-electric inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    New Chat
                  </button>
                </div>

                <section className="space-y-3">
                  <h2 className="font-display text-[18px] font-bold text-[#26334A] dark:text-white">Conversations ({threads.length})</h2>
                  {threads.length === 0 ? (
                    <div className="glass-panel rounded-[24px] p-6 text-[14px] text-[#52607A] dark:text-[#A9B5D6]">
                      No conversations yet. Start a chat to ask questions across your workspace sources.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                      {threads.map((t) => (
                        <div key={t.id} className="glass-panel rounded-[22px] p-4 flex items-center justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveThreadId(t.id);
                              setActiveView('chat');
                            }}
                            className="flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <p className="truncate font-semibold text-[#26334A] dark:text-white text-[14px]">{t.title}</p>
                            <p className="text-[12px] text-[#52607A] dark:text-[#A9B5D6] tabular-nums">
                              {t.messageCount ?? 0} messages · {t.updatedAt.slice(0, 10)}
                            </p>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteThread(t.id)}
                            aria-label={`Delete ${t.title}`}
                            className="p-1.5 rounded-full text-[#DC2626] dark:text-[#F87171] hover:bg-white/60 dark:hover:bg-white/10 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="space-y-3">
                  <h2 className="font-display text-[18px] font-bold text-[#26334A] dark:text-white">Saved Answers ({savedAnswers.length})</h2>
                  {savedAnswers.length === 0 ? (
                    <div className="glass-panel rounded-[24px] p-6 text-[14px] text-[#52607A] dark:text-[#A9B5D6]">
                      No saved answers yet. Click the bookmark icon on any assistant message to save it here.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {savedAnswers.map((sa) => (
                        <article key={sa.id} className="glass-panel rounded-[24px] p-5 space-y-3">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <h3 className="font-display text-[17px] font-bold text-[#26334A] dark:text-white">{sa.title}</h3>
                              <p className="text-[12px] text-[#52607A] dark:text-[#A9B5D6] tabular-nums">
                                {sa.createdAt.slice(0, 10)} · {sa.citations.length} citation{sa.citations.length === 1 ? '' : 's'}
                                {sa.sharedWithWorkspace ? ' · Shared' : ' · Private'}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleCopy(sa.id, sa.answer)}
                                aria-label="Copy saved answer"
                                className="p-1.5 rounded-full hover:bg-white/60 dark:hover:bg-white/10 cursor-pointer"
                              >
                                {copiedId === sa.id ? <Check className="h-4 w-4 text-[#0F766E]" /> : <Copy className="h-4 w-4" />}
                              </button>
                              {sa.userId === user.id && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await apiRequest(`/api/workspaces/${activeWorkspace.id}/saved-answers/${sa.id}`, { method: 'DELETE' });
                                    await loadWorkspaceData(activeWorkspace.id, threadSearch);
                                  }}
                                  aria-label={`Delete ${sa.title}`}
                                  className="p-1.5 rounded-full text-[#DC2626] dark:text-[#F87171] hover:bg-white/60 dark:hover:bg-white/10 cursor-pointer"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )}
                            </div>
                          </div>
                          {sa.question && <p className="text-[13px] font-medium text-[#52607A] dark:text-[#A9B5D6]">Q: {sa.question}</p>}
                          <MarkdownBody content={sa.answer} citations={sa.citations} onCitationClick={handleOpenCitation} />
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            ) : (
              /* AI Assistant Chat View — Glass container with Electric Blue bubbles & Floating Pill Composer */
              <div className="flex-1 min-h-0 flex flex-col glass-panel rounded-[28px] overflow-hidden">
                {/* Chat Mode & Scope Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-b border-white/55 dark:border-white/10">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center rounded-full glass-sub p-0.5 text-[12px]">
                      <button
                        type="button"
                        onClick={() => setAnswerMode('gemini')}
                        className={`px-3 py-1 rounded-full font-semibold whitespace-nowrap cursor-pointer ${
                          answerMode === 'gemini' ? 'btn-electric' : 'text-[#46556F] dark:text-[#BAC5E2]'
                        }`}
                      >
                        AI Grounded
                      </button>
                      <button
                        type="button"
                        onClick={() => setAnswerMode('local_search')}
                        className={`px-3 py-1 rounded-full font-semibold whitespace-nowrap cursor-pointer ${
                          answerMode === 'local_search' ? 'btn-electric' : 'text-[#46556F] dark:text-[#BAC5E2]'
                        }`}
                      >
                        Local Search
                      </button>
                    </div>

                    <select
                      aria-label="Search scope"
                      value={scopeMode}
                      onChange={(e) => {
                        setScopeMode(e.target.value as 'selected_sources' | 'whole_workspace');
                        setScopedSourceIds(undefined);
                      }}
                      className="glass-sub rounded-full px-3 py-1 text-[12px] font-semibold text-[#26334A] dark:text-[#EEF2FF]"
                    >
                      <option value="selected_sources" className="bg-white text-[#26334A]">
                        Selected Sources ({scopedSourceIds ? scopedSourceIds.length : selectedReadySources.length})
                      </option>
                      <option value="whole_workspace" className="bg-white text-[#26334A]">
                        Whole Workspace ({readySources.length})
                      </option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={!activeThreadId || messages.length === 0 || exportingThreadPdf}
                      onClick={handleExportThreadPdf}
                      title="Export current conversation and verified citations as PDF"
                      className="glass-sub inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold text-[#26334A] dark:text-[#EEF2FF] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    >
                      <FileDown className="h-3.5 w-3.5 text-[#536DFE] dark:text-[#85DDD5]" />
                      {exportingThreadPdf ? 'Exporting…' : 'Export PDF'}
                    </button>

                    <select
                      aria-label="Response language"
                      value={language}
                      onChange={(e) => handleChangeLanguageLive(e.target.value as LanguageCode)}
                      className="glass-sub rounded-full px-3 py-1 text-[12px] font-semibold text-[#26334A] dark:text-[#EEF2FF]"
                    >
                      <option value="en" className="bg-white text-[#26334A]">English</option>
                      <option value="hi" className="bg-white text-[#26334A]">हिन्दी</option>
                      <option value="hinglish" className="bg-white text-[#26334A]">Hinglish</option>
                    </select>
                  </div>
                </div>

                {exportNotice && (
                  <div
                    role="status"
                    className={`mx-5 mt-3 rounded-2xl border px-4 py-2 text-[12.5px] flex items-center justify-between gap-2 ${
                      exportNotice.ok
                        ? 'border-[#85DDD5] bg-[#F0FDFA]/90 dark:bg-[#0C2625]/80 text-[#0F766E] dark:text-[#85DDD5]'
                        : 'border-[#FCA5A5] bg-[#FEF2F2]/90 dark:bg-[#2B1214]/80 text-[#991B1B] dark:text-[#FECACA]'
                    }`}
                  >
                    <span>{exportNotice.message}</span>
                    <button
                      type="button"
                      aria-label="Dismiss notice"
                      onClick={() => setExportNotice(null)}
                      className="opacity-70 hover:opacity-100 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {/* Messages Stream */}
                <div ref={chatScrollRef} className="flex-1 overflow-y-auto pane-scroll chat-scroll-smooth px-4 sm:px-7 py-6">
                  <div className="max-w-[820px] mx-auto space-y-5">
                    {messages.length === 0 ? (
                      <div className="py-8 flex flex-col items-center text-center space-y-5">
                        <AiOrb size="lg" />
                        <div className="space-y-2 max-w-lg">
                          <h1 className="font-display text-[28px] font-bold text-[#26334A] dark:text-white">
                            Ask your knowledge base
                          </h1>
                          <p className="text-[14.5px] leading-relaxed text-[#52607A] dark:text-[#A9B5D6]">
                            Answers stay grounded strictly inside <strong className="text-[#26334A] dark:text-white">{activeWorkspace.name}</strong> with clickable citations.
                          </p>
                        </div>

                        {suggestions.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full pt-2">
                            {suggestions.map((q, idx) => (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => handleSendMessage(q)}
                                className="glass-strong rounded-[22px] p-4 text-left text-[13.5px] font-medium leading-snug text-[#26334A] dark:text-[#EEF2FF] hover:-translate-y-0.5 transition-transform cursor-pointer"
                              >
                                {q}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      messages.map((msg) => {
                        const isIncoming = animatedMessageIdsRef.current.has(msg.id);
                        return (
                        <article
                          key={msg.id}
                          className={
                            msg.role === 'user'
                              ? `ml-auto max-w-[82%] rounded-[24px] rounded-br-md bg-[#536DFE] px-5 py-3.5 text-[14.5px] leading-relaxed text-white shadow-[0_12px_26px_-10px_rgba(83,109,254,0.65)] ${
                                  isIncoming ? 'chat-msg-user-enter' : ''
                                }`
                              : `glass-strong rounded-[24px] rounded-bl-md p-5 space-y-3 ${
                                  isIncoming ? 'chat-msg-assistant-enter' : ''
                                }`
                          }
                        >
                          {msg.role === 'user' ? (
                            <div className="space-y-1.5">
                              <p className="whitespace-pre-wrap">{msg.content}</p>
                              <div className="flex items-center justify-end gap-2 text-white/75">
                                <button type="button" onClick={() => setQuestion(msg.content)} aria-label="Edit prompt" className="hover:text-white cursor-pointer">
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button type="button" onClick={() => handleSendMessage(msg.content, msg.id)} aria-label="Retry message" className="hover:text-white cursor-pointer">
                                  <RotateCcw className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#52607A] dark:text-[#A9B5D6]">
                                <span className="font-medium">
                                  {msg.aiGeneratedLabel ? `AI-Generated Draft · ${msg.modelUsed || 'Gemini'}` : 'Local Keyword Search (No AI)'} · {msg.citations.length} ref{msg.citations.length === 1 ? '' : 's'}
                                </span>
                                <div className="flex items-center gap-1">
                                  <button type="button" onClick={() => handleCopy(msg.id, msg.content)} aria-label="Copy answer" className="rounded-full p-1.5 hover:bg-white/60 dark:hover:bg-white/10 cursor-pointer">
                                    {copiedId === msg.id ? <Check className="h-3.5 w-3.5 text-[#0F766E]" /> : <Copy className="h-3.5 w-3.5" />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSaveDialogMsg(msg);
                                      setSaveTitle('Saved Knowledge Answer');
                                      setSaveShare(false);
                                    }}
                                    aria-label="Save answer"
                                    className="rounded-full p-1.5 hover:bg-white/60 dark:hover:bg-white/10 cursor-pointer"
                                  >
                                    <Bookmark className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await apiRequest(`/api/workspaces/${activeWorkspace.id}/threads/${activeThreadId}/messages/${msg.id}`, { method: 'DELETE' });
                                      setMessages((prev) => prev.filter((m) => m.id !== msg.id));
                                    }}
                                    aria-label="Delete message"
                                    className="rounded-full p-1.5 hover:text-[#DC2626] cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>

                              {(msg.weakEvidence || msg.contraryEvidenceCount > 0) && (
                                <div className="rounded-2xl border border-[#FCD34D] bg-[#FFFBEB]/85 dark:bg-[#271C08]/80 px-3.5 py-2 text-[12.5px] text-[#92400E] dark:text-[#FDE68A] flex items-center gap-2">
                                  <AlertTriangle className="h-4 w-4 shrink-0" />
                                  <span>
                                    {msg.weakEvidence
                                      ? 'Limited direct evidence found in the current scope — verify manually.'
                                      : `Conflicting or competing evidence detected (${msg.contraryEvidenceCount} item${msg.contraryEvidenceCount === 1 ? '' : 's'}).`}
                                  </span>
                                </div>
                              )}

                              <MarkdownBody content={msg.content} citations={msg.citations} onCitationClick={handleOpenCitation} />

                              {msg.citations.length > 0 && (
                                <div className="pt-2 border-t border-white/55 dark:border-white/10 space-y-2">
                                  <p className="text-[11.5px] font-semibold text-[#52607A] dark:text-[#A9B5D6]">Verified References</p>
                                  <div className="flex flex-wrap gap-2">
                                    {msg.citations.map((cit) => (
                                      <button
                                        key={cit.index}
                                        type="button"
                                        onClick={() => handleOpenCitation(cit)}
                                        className="glass-sub rounded-full px-3 py-1 text-[12px] text-[#26334A] dark:text-[#EEF2FF] hover:border-[#536DFE] cursor-pointer text-left"
                                      >
                                        <span className="font-mono font-bold text-[#536DFE] dark:text-[#85DDD5]">[{cit.index}]</span>{' '}
                                        {cit.sourceTitle} · {cit.sheetName ? `Sheet ${cit.sheetName}` : `p.${cit.pageNumber}`}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {msg.verificationNotes.length > 0 && (
                                <div>
                                  <button
                                    type="button"
                                    onClick={() => setShowNotesForId((prev) => (prev === msg.id ? null : msg.id))}
                                    className="text-[12px] font-semibold text-[#536DFE] dark:text-[#85DDD5] hover:underline cursor-pointer"
                                  >
                                    {showNotesForId === msg.id ? 'Hide verification notes' : `Show verification notes (${msg.verificationNotes.length})`}
                                  </button>
                                  {showNotesForId === msg.id && (
                                    <ul className="mt-2 space-y-1 list-disc pl-5 text-[12px] text-[#52607A] dark:text-[#A9B5D6]">
                                      {msg.verificationNotes.map((note, idx) => <li key={idx}>{note}</li>)}
                                    </ul>
                                  )}
                                </div>
                              )}
                            </>
                          )}
                        </article>
                        );
                      })
                    )}

                    {sending && (
                      <div className="chat-msg-assistant-enter glass-strong rounded-[24px] rounded-bl-md px-5 py-4 flex items-center gap-3 text-[13.5px] text-[#52607A] dark:text-[#A9B5D6]">
                        <AiOrb size="sm" pulse />
                        <span className="flex items-center gap-2">
                          Retrieving passages and verifying citations
                          <span className="inline-flex items-center gap-1" aria-hidden="true">
                            <span className="typing-dot h-1.5 w-1.5 rounded-full bg-[#536DFE] dark:bg-[#85DDD5]" />
                            <span className="typing-dot h-1.5 w-1.5 rounded-full bg-[#536DFE] dark:bg-[#85DDD5]" />
                            <span className="typing-dot h-1.5 w-1.5 rounded-full bg-[#536DFE] dark:bg-[#85DDD5]" />
                          </span>
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Floating Pill Composer matching visual reference */}
                <div className="px-4 sm:px-7 pb-4 pt-2">
                  <div className="max-w-[820px] mx-auto space-y-2">
                    {chatError && (
                      <div role="alert" className="rounded-2xl border border-[#FCA5A5] bg-[#FEF2F2]/90 dark:bg-[#2B1214]/85 px-4 py-2.5 text-[12.5px] text-[#991B1B] dark:text-[#FECACA] flex flex-wrap items-center justify-between gap-2.5">
                        <span className="flex-1 min-w-[200px]">{chatError}</span>
                        {chatErrorCode?.startsWith('BYOK_') && (
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => setActiveView('settings')}
                              className="btn-electric rounded-full px-3.5 py-1 text-[12px] font-semibold cursor-pointer whitespace-nowrap"
                            >
                              Open AI Provider &amp; API Keys
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setAnswerMode('local_search');
                                setChatError(null);
                                setChatErrorCode(null);
                              }}
                              className="glass-sub rounded-full px-3 py-1 text-[12px] font-semibold text-[#26334A] dark:text-[#EEF2FF] cursor-pointer whitespace-nowrap"
                            >
                              Switch to Local Search
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                    {/* Pre-saved Prompt Quick-Picker Dropdown directly above composer */}
                    <div ref={promptPickerRef} className="relative flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        aria-expanded={promptPickerOpen}
                        aria-haspopup="listbox"
                        onClick={() => setPromptPickerOpen((open) => !open)}
                        className="glass-sub inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-semibold text-[#26334A] dark:text-[#EEF2FF] hover:bg-white/85 dark:hover:bg-white/15 cursor-pointer transition-colors"
                      >
                        <Sparkles className="h-3.5 w-3.5 text-[#536DFE] dark:text-[#85DDD5]" />
                        <span>Quick Prompts</span>
                        <span className="text-[10.5px] font-mono opacity-65 tabular-nums">
                          ({savedPrompts.length + quickWorkflowTemplates.length})
                        </span>
                        {promptPickerOpen ? (
                          <ChevronDown className="h-3.5 w-3.5 opacity-70" />
                        ) : (
                          <ChevronUp className="h-3.5 w-3.5 opacity-70" />
                        )}
                      </button>

                      {promptPickerOpen && (
                        <div
                          role="listbox"
                          aria-label="Pre-saved prompts and occupation workflows"
                          className="absolute bottom-full left-0 mb-2 w-full sm:w-[440px] max-h-[310px] overflow-y-auto pane-scroll glass-strong rounded-[22px] p-3 z-30 shadow-[0_20px_48px_-14px_rgba(38,51,74,0.32)] space-y-3"
                        >
                          {savedPrompts.length > 0 && (
                            <div className="space-y-1">
                              <p className="px-2 text-[11px] font-bold uppercase tracking-wider text-[#536DFE] dark:text-[#85DDD5]">
                                Saved Workspace Prompts
                              </p>
                              {savedPrompts.map((sp) => (
                                <div
                                  key={sp.id}
                                  className="flex items-center justify-between gap-2 rounded-2xl px-2.5 py-2 hover:bg-white/75 dark:hover:bg-white/10 transition-colors"
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setQuestion(sp.prompt);
                                      setPromptPickerOpen(false);
                                    }}
                                    className="flex-1 min-w-0 text-left cursor-pointer"
                                  >
                                    <p className="text-[12.5px] font-semibold text-[#26334A] dark:text-white truncate">
                                      {sp.title}
                                    </p>
                                    <p className="text-[11px] text-[#52607A] dark:text-[#A9B5D6] truncate">
                                      {sp.prompt}
                                    </p>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={sending}
                                    onClick={() => {
                                      setPromptPickerOpen(false);
                                      void handleSendMessage(sp.prompt);
                                    }}
                                    title="Run prompt immediately"
                                    aria-label={`Run ${sp.title} now`}
                                    className="btn-electric inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full disabled:opacity-45 cursor-pointer"
                                  >
                                    <Send className="h-3 w-3" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}

                          <div className="space-y-1">
                            <div className="flex items-center justify-between px-2">
                              <p className="text-[11px] font-bold uppercase tracking-wider text-[#52607A] dark:text-[#A9B5D6]">
                                Occupation Workflows · {occupationLabel(activeWorkspace.occupation)}
                              </p>
                              <button
                                type="button"
                                onClick={() => {
                                  setPromptPickerOpen(false);
                                  setActiveView('tools');
                                }}
                                className="text-[11px] font-semibold text-[#536DFE] dark:text-[#85DDD5] hover:underline cursor-pointer"
                              >
                                Manage
                              </button>
                            </div>
                            {quickWorkflowTemplates.length === 0 ? (
                              <p className="px-2 py-2 text-[12px] text-[#64748B] dark:text-[#8E9BBF]">
                                No workflow templates yet. Create one in AI Tools.
                              </p>
                            ) : (
                              quickWorkflowTemplates.map((tpl) => (
                                <div
                                  key={tpl.id}
                                  className="flex items-center justify-between gap-2 rounded-2xl px-2.5 py-2 hover:bg-white/75 dark:hover:bg-white/10 transition-colors"
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setQuestion(tpl.promptTemplate);
                                      setPromptPickerOpen(false);
                                    }}
                                    className="flex-1 min-w-0 text-left cursor-pointer"
                                  >
                                    <p className="text-[12.5px] font-semibold text-[#26334A] dark:text-white truncate">
                                      {tpl.title}
                                    </p>
                                    <p className="text-[11px] text-[#52607A] dark:text-[#A9B5D6] truncate">
                                      {tpl.description || tpl.promptTemplate}
                                    </p>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={sending}
                                    onClick={() => {
                                      setPromptPickerOpen(false);
                                      void handleSendMessage(tpl.promptTemplate);
                                    }}
                                    title="Run workflow immediately"
                                    aria-label={`Run ${tpl.title} now`}
                                    className="btn-electric inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full disabled:opacity-45 cursor-pointer"
                                  >
                                    <Send className="h-3 w-3" />
                                  </button>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleSendMessage();
                      }}
                      className="glass-strong rounded-full p-1.5 pl-4 flex items-center gap-2"
                    >
                      <input
                        type="text"
                        value={question}
                        onChange={(e) => setQuestion(e.target.value)}
                        placeholder={
                          answerMode === 'gemini'
                            ? 'Chat here… grounded in your workspace sources'
                            : 'Search exact keywords across your workspace…'
                        }
                        className="flex-1 min-w-0 bg-transparent text-[14px] text-[#26334A] dark:text-white placeholder:text-[#74829B] dark:placeholder:text-[#98A4C7] focus:outline-none py-2"
                      />
                      <button
                        type="submit"
                        disabled={sending || !question.trim()}
                        aria-label="Send message"
                        className="btn-electric inline-flex h-10 px-5 items-center justify-center gap-1.5 rounded-full text-[13px] font-semibold disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Send
                      </button>
                    </form>
                    <p className="text-center text-[11px] text-[#52607A] dark:text-[#8E9BBF]">
                      AI answers are drafts for review and do not replace licensed professional judgment.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </main>

          {/* Right Floating Source Viewer Panel */}
          {viewerOpen && activeWorkspace && (
            <div className="fixed inset-0 z-50 p-2 lg:p-0 lg:static lg:z-auto flex justify-end bg-[#18203B]/40 backdrop-blur-xs lg:bg-transparent lg:backdrop-blur-none">
              <SourceViewer
                workspaceId={activeWorkspace.id}
                sourceId={viewerSourceId}
                activeCitation={activeCitation}
                canEdit={canEdit}
                onClose={() => setViewerOpen(false)}
                onSourceUpdated={() => loadWorkspaceData(activeWorkspace.id, threadSearch)}
              />
            </div>
          )}
        </div>
      </div>

      {/* Create Workspace Modal */}
      {showNewWsModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#18203B]/45 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Create new workspace"
        >
          <form onSubmit={handleCreateWorkspace} className="w-full max-w-md glass-strong rounded-[28px] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-[20px] font-bold text-[#26334A] dark:text-[#F4F6FF]">New Workspace</h2>
              <button type="button" onClick={() => setShowNewWsModal(false)} aria-label="Close modal" className="rounded-full p-1.5 hover:bg-white/60 dark:hover:bg-white/10 cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            {wsCreateError && <p className="text-[13px] text-[#DC2626] dark:text-[#F87171]">{wsCreateError}</p>}
            <div className="space-y-3">
              <input type="text" required value={newWsName} onChange={(e) => setNewWsName(e.target.value)} placeholder="Workspace Name (e.g. Clinic SOPs)" className="w-full glass-input rounded-2xl px-4 py-2.5 text-[13.5px]" />
              <div className="grid grid-cols-2 gap-3">
                <select value={newWsType} onChange={(e) => setNewWsType(e.target.value as WorkspaceType)} className="glass-input rounded-2xl px-3 py-2 text-[13px]">
                  <option value="personal" className="bg-white text-[#26334A]">Personal</option>
                  <option value="team" className="bg-white text-[#26334A]">Team</option>
                  <option value="organization" className="bg-white text-[#26334A]">Organization</option>
                </select>
                <select value={newWsOccupation} onChange={(e) => setNewWsOccupation(e.target.value as OccupationDomain)} className="glass-input rounded-2xl px-3 py-2 text-[13px]">
                  {OCCUPATION_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value} className="bg-white text-[#26334A]">{o.label}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input type="text" value={newWsRegion} onChange={(e) => setNewWsRegion(e.target.value)} placeholder="Region" className="glass-input rounded-2xl px-4 py-2 text-[13px]" />
                <input type="text" value={newWsDept} onChange={(e) => setNewWsDept(e.target.value)} placeholder="Department" className="glass-input rounded-2xl px-4 py-2 text-[13px]" />
              </div>
              <input type="text" value={newWsDesc} onChange={(e) => setNewWsDesc(e.target.value)} placeholder="Description (optional)" className="w-full glass-input rounded-2xl px-4 py-2 text-[13px]" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowNewWsModal(false)} className="glass-sub rounded-full px-4 py-2 text-[13px] font-semibold cursor-pointer">
                Cancel
              </button>
              <button type="submit" className="btn-electric rounded-full px-5 py-2 text-[13px] font-semibold cursor-pointer">
                Create Workspace
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Save Answer Dialog */}
      {saveDialogMsg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#18203B]/45 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Save answer"
        >
          <form onSubmit={handleConfirmSaveAnswer} className="w-full max-w-md glass-strong rounded-[28px] p-6 space-y-4">
            <h2 className="font-display text-[19px] font-bold text-[#26334A] dark:text-[#F4F6FF]">Save Answer</h2>
            <input type="text" required value={saveTitle} onChange={(e) => setSaveTitle(e.target.value)} placeholder="Title for this saved answer" className="w-full glass-input rounded-2xl px-4 py-2.5 text-[13.5px]" />
            <label className="flex items-center gap-2 text-[13px] text-[#46556F] dark:text-[#A9B5D6] cursor-pointer">
              <input type="checkbox" checked={saveShare} onChange={(e) => setSaveShare(e.target.checked)} className="accent-[#536DFE]" />
              Share with all members of this workspace
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setSaveDialogMsg(null)} className="glass-sub rounded-full px-4 py-2 text-[13px] font-semibold cursor-pointer">
                Cancel
              </button>
              <button type="submit" className="btn-electric rounded-full px-5 py-2 text-[13px] font-semibold cursor-pointer">
                Save Answer
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
