import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  MessageSquare,
  Play,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Zap,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {
  deleteAssistantMemory,
  fetchAssistantMemory,
  saveAssistantMemory,
  streamAdminAiChat,
  updateAssistantMemory,
  type AdminAiLanguage,
} from '../services/adminToolsService';
import {
  loadAssistantMemoryFromCache,
  saveAssistantMemoryToCache,
} from '../services/indexedDb';
import {fetchAdminAnnouncements} from '../services/learningHubService';
import {fetchAdminEnrollments} from '../services/onlineEnrollmentService';
import {fetchMasterAuditLedger, fetchMasterHealth} from '../services/sovereignService';
import type {
  AssistantActionExecutionRecord,
  AssistantMemoryCategory,
  AssistantMemoryItem,
  AssistantProposedAction,
} from '../types/school';
import {executeAssistantAction} from '../utils/assistantActions';
import {
  ASSISTANT_DEFAULT_LANG_LS_KEY,
  buildLiveSchoolContext,
  containsSensitiveMemoryData,
  extractAssistantActionBlock,
  findMatchingMemory,
  parseNaturalMemoryCommand,
  stripAssistantActionBlock,
  type PendingEnrollmentBreakdown,
} from '../utils/assistantContext';

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  actions?: AssistantProposedAction[];
}

const LANG_OPTIONS: Array<{id: AdminAiLanguage; label: string; aria: string}> = [
  {id: 'en', label: 'EN', aria: 'English'},
  {id: 'om', label: 'OM', aria: 'Afaan Oromo'},
  {id: 'am', label: 'AM', aria: 'Amharic'},
];

const MEMORY_CATEGORIES: Array<{id: AssistantMemoryCategory; label: string}> = [
  {id: 'RULE', label: 'Rule'},
  {id: 'GOAL', label: 'Goal'},
  {id: 'PREFERENCE', label: 'Preference'},
  {id: 'NOTE', label: 'Note'},
];

const STARTER_CHIPS: string[] = [
  'Run a Term Readiness Check',
  'Improve Grade 12 pass rates',
  'Draft an Afaan Oromo parent notice',
  'Open Pending Online Approvals',
];

function readInitialDefaultLang(settingVal?: AdminAiLanguage): AdminAiLanguage {
  if (settingVal === 'en' || settingVal === 'om' || settingVal === 'am') {
    return settingVal;
  }
  try {
    const mirror = localStorage.getItem(ASSISTANT_DEFAULT_LANG_LS_KEY);
    if (mirror === 'en' || mirror === 'om' || mirror === 'am') return mirror;
  } catch {
    // ignore storage errors
  }
  return 'om';
}

function formatExecutedTime(date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

interface AdminAiStrategyChatProps {
  /** When true, fills parent flex container without duplicate card border/header (used inside AdminChatSheet). */
  embedded?: boolean;
  onCloseSheet?: () => void;
}

export const AdminAiStrategyChat: React.FC<AdminAiStrategyChatProps> = ({
  embedded = false,
  onCloseSheet,
}) => {
  const {
    snapshot,
    settings,
    session,
    isAdmin,
    isMasterAdmin,
    isOnline,
    autoSyncEnabled,
    pendingEnrollmentCount,
    updateSettings,
    navigateAndScrollTo,
    checkForUpdateAndSync,
    showToast,
  } = useSchool();

  const savedDefaultLang = readInitialDefaultLang(settings.assistantDefaultLang);
  const autoRunSafe = Boolean(settings.assistantAutoRunSafeActions);

  const [activeTab, setActiveTab] = useState<'chat' | 'memory'>('chat');
  const [language, setLanguage] = useState<AdminAiLanguage>(savedDefaultLang);
  const [privacyOpen, setPrivacyOpen] = useState(false);

  // Chat state
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [awaitingFirstChunk, setAwaitingFirstChunk] = useState(false);
  const [error, setError] = useState('');
  const [lastPrompt, setLastPrompt] = useState('');
  const [runningActionId, setRunningActionId] = useState<string | null>(null);
  const [actionResults, setActionResults] = useState<
    Record<string, AssistantActionExecutionRecord>
  >({});

  // Persistent memory state
  const [memories, setMemories] = useState<AssistantMemoryItem[]>([]);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memoryError, setMemoryError] = useState('');
  const [newMemCategory, setNewMemCategory] = useState<AssistantMemoryCategory>('RULE');
  const [newMemText, setNewMemText] = useState('');
  const [memorySaving, setMemorySaving] = useState(false);

  // Live operational metadata fetched silently on open
  const [pendingBreakdown, setPendingBreakdown] = useState<PendingEnrollmentBreakdown>({
    total: pendingEnrollmentCount,
    grade9: 0,
    transferred: 0,
    promoted: 0,
    repeated: 0,
  });
  const [activeAnnouncementCount, setActiveAnnouncementCount] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const autoExecutedIdsRef = useRef<Set<string>>(new Set());

  // Sync language whenever saved default changes across sync
  useEffect(() => {
    setLanguage(savedDefaultLang);
  }, [savedDefaultLang]);

  // Clear ephemeral chat history automatically on Lock Workspace, Sign Out, or role change
  useEffect(() => {
    if (!session.isUnlocked || !isAdmin) {
      abortRef.current?.abort();
      setMessages([]);
      setInput('');
      setError('');
      setLastPrompt('');
      setStreaming(false);
      setAwaitingFirstChunk(false);
      setActionResults({});
      autoExecutedIdsRef.current.clear();
    }
  }, [session.isUnlocked, isAdmin]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  // Load cached memory immediately, then hydrate from D1 when online
  const refreshMemory = useCallback(async () => {
    if (!isAdmin || !session.isUnlocked) return;
    const cached = await loadAssistantMemoryFromCache();
    if (cached.length > 0) setMemories(cached);

    if (!isOnline || !settings.cloudSync.publicKey?.trim()) return;
    setMemoryLoading(true);
    setMemoryError('');
    try {
      const res = await fetchAssistantMemory(settings.cloudSync, settings.deviceId);
      if (res.ok) {
        setMemories(res.items);
        await saveAssistantMemoryToCache(res.items);
      } else if (res.error && res.error !== 'Offline') {
        setMemoryError(res.error);
      }
    } finally {
      setMemoryLoading(false);
    }
  }, [isAdmin, session.isUnlocked, isOnline, settings.cloudSync, settings.deviceId]);

  useEffect(() => {
    void refreshMemory();
  }, [refreshMemory]);

  // Load live pending application breakdown & active announcement count silently
  useEffect(() => {
    if (!isAdmin || !session.isUnlocked) return;
    setPendingBreakdown((prev) => ({...prev, total: pendingEnrollmentCount}));
    if (!isOnline || !settings.cloudSync.publicKey?.trim()) return;
    let cancelled = false;
    void fetchAdminEnrollments(settings.cloudSync, settings.deviceId).then((res) => {
      if (cancelled || !res.ok || !Array.isArray(res.applications)) return;
      const pending = res.applications.filter((r) => r.decisionStatus === 'PENDING_APPROVAL');
      let grade9 = 0;
      let transferred = 0;
      let promoted = 0;
      let repeated = 0;
      for (const r of pending) {
        if (r.studentType === 'Promoted') promoted += 1;
        else if (r.studentType === 'Repeated') repeated += 1;
        else if (r.newAdmissionSubtype === 'TRANSFERRED') transferred += 1;
        else grade9 += 1;
      }
      setPendingBreakdown({
        total: pending.length,
        grade9,
        transferred,
        promoted,
        repeated,
      });
    });
    void fetchAdminAnnouncements(settings.cloudSync, settings.deviceId).then((res) => {
      if (cancelled || !res.ok) return;
      setActiveAnnouncementCount(res.announcements.length);
    });
    return () => {
      cancelled = true;
    };
  }, [isAdmin, session.isUnlocked, isOnline, pendingEnrollmentCount, settings.cloudSync, settings.deviceId]);

  // Auto-grow composer textarea smoothly up to ~5 lines
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(Math.max(el.scrollHeight, 52), 128);
    el.style.height = `${nextHeight}px`;
  }, [input]);

  // Keep latest message / typing indicator scrolled into view
  useEffect(() => {
    if (activeTab === 'chat') {
      threadEndRef.current?.scrollIntoView({behavior: 'smooth', block: 'end'});
    }
  }, [messages, awaitingFirstChunk, error, activeTab, actionResults]);

  const [sovereignContext, setSovereignContext] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    if (!isMasterAdmin) {
      setSovereignContext(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const [ledgerRes, healthRes] = await Promise.all([
        fetchMasterAuditLedger(settings.cloudSync, settings.deviceId, {limit: 20}),
        fetchMasterHealth(settings.cloudSync, settings.deviceId),
      ]);
      if (cancelled) return;
      const actionCounts: Record<string, number> = {};
      const ledgerEntries = Array.isArray(ledgerRes?.entries) ? ledgerRes.entries : [];
      if (ledgerRes?.ok) {
        for (const e of ledgerEntries) {
          if (e?.actionType) {
            actionCounts[e.actionType] = (actionCounts[e.actionType] || 0) + 1;
          }
        }
      }
      setSovereignContext({
        sovereignMode: true,
        auditLedgerSummary: ledgerRes?.ok
          ? {
              recentEventCount: ledgerEntries.length,
              byActionType: actionCounts,
              recentCollections: Array.from(
                new Set(ledgerEntries.map((e) => e?.collection).filter(Boolean)),
              ).slice(0, 12),
            }
          : null,
        systemTelemetry:
          healthRes.ok && healthRes.health
            ? {
                d1LatencyMs: healthRes.health.d1LatencyMs,
                r2LatencyMs: healthRes.health.r2LatencyMs,
                d1RowCounts: healthRes.health.d1RowCounts,
                geminiConfigured: healthRes.health.geminiConfigured,
                cbeSmsCount: healthRes.health.cbeSmsCount,
                lockdown: healthRes.health.lockdown,
              }
            : null,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [isMasterAdmin, settings.cloudSync, settings.deviceId]);

  const {context: liveContext, privacyChips} = useMemo(() => {
    const base = buildLiveSchoolContext(
      snapshot,
      settings,
      pendingBreakdown,
      activeAnnouncementCount,
      autoSyncEnabled,
    );
    if (isMasterAdmin && sovereignContext) {
      return {
        context: {...base.context, ...sovereignContext},
        privacyChips: [...base.privacyChips, 'Sovereign Telemetry (Anonymized)'],
      };
    }
    return base;
  }, [
    snapshot,
    settings,
    pendingBreakdown,
    activeAnnouncementCount,
    autoSyncEnabled,
    isMasterAdmin,
    sovereignContext,
  ]);

  const activeMemoryRules = useMemo(
    () =>
      memories
        .filter((m) => m.isActive)
        .map((m) => ({category: m.category, content: m.content})),
    [memories],
  );

  const persistMemoryList = useCallback(async (next: AssistantMemoryItem[]) => {
    setMemories(next);
    await saveAssistantMemoryToCache(next);
  }, []);

  const handleAddMemory = useCallback(
    async (
      category: AssistantMemoryCategory,
      content: string,
    ): Promise<{ok: boolean; message: string}> => {
      const trimmed = content.trim();
      const sensitiveErr = containsSensitiveMemoryData(trimmed);
      if (sensitiveErr) {
        setMemoryError(sensitiveErr);
        return {ok: false, message: sensitiveErr};
      }
      setMemoryError('');
      setMemorySaving(true);
      try {
        const now = new Date().toISOString();
        const res = await saveAssistantMemory(settings.cloudSync, settings.deviceId, {
          category,
          content: trimmed,
          isActive: true,
        });
        if (res.ok && res.item) {
          const next = [res.item, ...memories.filter((m) => m.memoryId !== res.item!.memoryId)];
          await persistMemoryList(next);
          showToast('Saved rule to Assistant Memory');
          return {ok: true, message: `Saved [${category}] "${trimmed}" to persistent memory.`};
        }
        // Offline fallback: keep locally in IndexedDB cache
        const localItem: AssistantMemoryItem = {
          memoryId: `MEM-LOCAL-${Date.now()}`,
          category,
          content: trimmed,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        };
        const next = [localItem, ...memories];
        await persistMemoryList(next);
        showToast('Saved locally — will sync when online');
        return {
          ok: true,
          message: `Saved [${category}] locally (offline).`,
        };
      } finally {
        setMemorySaving(false);
      }
    },
    [memories, persistMemoryList, settings.cloudSync, settings.deviceId, showToast],
  );

  const handleToggleMemory = useCallback(
    async (item: AssistantMemoryItem) => {
      const nextActive = !item.isActive;
      const next = memories.map((m) =>
        m.memoryId === item.memoryId ? {...m, isActive: nextActive} : m,
      );
      await persistMemoryList(next);
      if (isOnline && !item.memoryId.startsWith('MEM-LOCAL-')) {
        await updateAssistantMemory(settings.cloudSync, settings.deviceId, item.memoryId, {
          isActive: nextActive,
        });
      }
    },
    [memories, persistMemoryList, isOnline, settings.cloudSync, settings.deviceId],
  );

  const handleDeleteMemory = useCallback(
    async (memoryId: string): Promise<{ok: boolean; message: string}> => {
      const target = memories.find((m) => m.memoryId === memoryId);
      const next = memories.filter((m) => m.memoryId !== memoryId);
      await persistMemoryList(next);
      if (isOnline && !memoryId.startsWith('MEM-LOCAL-')) {
        await deleteAssistantMemory(settings.cloudSync, settings.deviceId, memoryId);
      }
      showToast('Removed rule from Assistant Memory');
      return {
        ok: true,
        message: target ? `Deleted rule: "${target.content}".` : 'Rule deleted from memory.',
      };
    },
    [memories, persistMemoryList, isOnline, settings.cloudSync, settings.deviceId, showToast],
  );

  const handleExecuteAction = useCallback(
    async (action: AssistantProposedAction) => {
      if (runningActionId) return;
      setRunningActionId(action.id);
      try {
        const res = await executeAssistantAction(action, {
          snapshot,
          settings,
          session,
          memories,
          updateSettings,
          navigateAndScrollTo,
          checkForUpdateAndSync,
          onAddMemory: handleAddMemory,
          onDeleteMemory: handleDeleteMemory,
          showToast,
          onCloseSheet,
        });
        setActionResults((prev) => ({
          ...prev,
          [action.id]: {
            status: res.ok ? 'done' : 'error',
            executedAtLabel: formatExecutedTime(),
            message: res.message,
          },
        }));
      } finally {
        setRunningActionId(null);
      }
    },
    [
      runningActionId,
      snapshot,
      settings,
      session,
      memories,
      updateSettings,
      navigateAndScrollTo,
      checkForUpdateAndSync,
      handleAddMemory,
      handleDeleteMemory,
      showToast,
      onCloseSheet,
    ],
  );

  if (!isAdmin || !session.isUnlocked) return null;

  const isCurrentLangDefault = language === savedDefaultLang;

  const handleSetDefaultLanguage = () => {
    updateSettings({assistantDefaultLang: language});
    try {
      localStorage.setItem(ASSISTANT_DEFAULT_LANG_LS_KEY, language);
    } catch {
      // ignore storage errors
    }
    const label = LANG_OPTIONS.find((l) => l.id === language)?.aria || language.toUpperCase();
    showToast(`Assistant default language set to ${label}`);
  };

  const handleToggleAutoRunSafe = () => {
    const next = !autoRunSafe;
    updateSettings({assistantAutoRunSafeActions: next});
    showToast(
      next
        ? 'Auto-Run Safe Actions enabled (approvals & broadcasts still confirm).'
        : 'Auto-Run Safe Actions turned off.',
    );
  };

  const runPrompt = async (rawPrompt: string, baseHistory: ChatMessage[]) => {
    const prompt = rawPrompt.trim();
    if (!prompt || streaming) return;

    setError('');
    setLastPrompt(prompt);
    setInput('');
    setActiveTab('chat');

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: prompt,
    };

    // Instant client-side recognition for natural "Remember that..." / "Forget..." commands
    const naturalMem = parseNaturalMemoryCommand(prompt);
    if (naturalMem?.kind === 'remember') {
      const sensitiveErr = containsSensitiveMemoryData(naturalMem.content);
      if (sensitiveErr) {
        setMessages([
          ...baseHistory,
          userMsg,
          {
            id: `m-${Date.now() + 1}`,
            role: 'model',
            text: sensitiveErr,
          },
        ]);
        return;
      }
      const action: AssistantProposedAction = {
        id: `act-mem-${Date.now()}`,
        type: 'SAVE_MEMORY_RULE',
        riskLevel: 'safe',
        title: 'Save to Assistant Memory',
        summary: `Save as [${naturalMem.category}] so future sessions follow this rule.`,
        impact: naturalMem.content,
        params: {category: naturalMem.category, content: naturalMem.content},
      };
      const assistantMsg: ChatMessage = {
        id: `m-${Date.now() + 1}`,
        role: 'model',
        text: `Got it — I prepared this ${naturalMem.category.toLowerCase()} for your standing Assistant Memory so I remember it across sessions and devices.`,
        actions: [action],
      };
      setMessages([...baseHistory, userMsg, assistantMsg]);
      if (autoRunSafe && !autoExecutedIdsRef.current.has(action.id)) {
        autoExecutedIdsRef.current.add(action.id);
        void handleExecuteAction(action);
      }
      return;
    }

    if (naturalMem?.kind === 'forget') {
      const match = findMatchingMemory(memories, naturalMem.query);
      if (!match) {
        setMessages([
          ...baseHistory,
          userMsg,
          {
            id: `m-${Date.now() + 1}`,
            role: 'model',
            text: `I couldn't find a saved rule matching "${naturalMem.query}". Check the Memory & Rules tab to review or remove saved items.`,
          },
        ]);
        return;
      }
      const action: AssistantProposedAction = {
        id: `act-del-${Date.now()}`,
        type: 'DELETE_MEMORY_RULE',
        riskLevel: 'confirm',
        title: 'Remove Memory Rule',
        summary: `Remove this saved [${match.category}] instruction from Assistant Memory.`,
        impact: match.content,
        params: {memoryId: match.memoryId, query: match.content},
      };
      setMessages([
        ...baseHistory,
        userMsg,
        {
          id: `m-${Date.now() + 1}`,
          role: 'model',
          text: `I found a matching saved rule. Tap Execute Now to remove it from Assistant Memory.`,
          actions: [action],
        },
      ]);
      return;
    }

    if (!isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      const offlineMsg =
        language === 'om'
          ? 'Offline — Cloud AI yeroo ammaa dhaabbateera. Yeroo interneetiin deebi’u irra deebi’aa yaalaa; xiinxala fi gabateewwan local IndexedDB irraa itti fufanii hojjetu.'
          : language === 'am'
            ? 'ከመስመር ውጭ — የክላውድ AI ጊዜያዊ ቆሟል። ኢንተርኔት ሲመለስ እንደገና ይሞክሩ፤ አካባቢያዊ ገበታዎችና ማጠቃለያዎች ከIndexedDB መሥራታቸውን ይቀጥላሉ።'
            : 'Offline — Cloud AI paused. Reconnect to send AI strategy prompts; all local charts, tables, and on-device summaries continue working from IndexedDB.';
      setError(offlineMsg);
      setMessages([
        ...baseHistory,
        userMsg,
        {
          id: `m-${Date.now() + 1}`,
          role: 'model',
          text: offlineMsg,
        },
      ]);
      return;
    }

    const modelId = `m-${Date.now() + 1}`;
    const nextHistory = [...baseHistory, userMsg];
    setMessages(nextHistory);
    setStreaming(true);
    setAwaitingFirstChunk(true);

    const controller = new AbortController();
    abortRef.current = controller;
    let receivedAnyChunk = false;
    let rawAccumulated = '';
    let serverActionsReceived = false;

    const handleValidatedActions = (actions: AssistantProposedAction[]) => {
      serverActionsReceived = true;
      setMessages((prev) =>
        prev.map((m) => (m.id === modelId ? {...m, actions} : m)),
      );
      if (autoRunSafe) {
        const firstSafe = actions.find((a) => a.riskLevel === 'safe');
        if (firstSafe && !autoExecutedIdsRef.current.has(firstSafe.id)) {
          autoExecutedIdsRef.current.add(firstSafe.id);
          void handleExecuteAction(firstSafe);
        }
      }
    };

    try {
      const res = await streamAdminAiChat(
        settings.cloudSync,
        settings.deviceId,
        {
          language,
          messages: nextHistory.map((m) => ({
            role: m.role,
            text: stripAssistantActionBlock(m.text),
          })),
          liveContext,
          memoryRules: activeMemoryRules,
        },
        (delta) => {
          if (!delta) return;
          rawAccumulated += delta;
          const cleanDisplay = stripAssistantActionBlock(rawAccumulated);
          if (!receivedAnyChunk) {
            receivedAnyChunk = true;
            setAwaitingFirstChunk(false);
            setMessages((prev) => [
              ...prev,
              {id: modelId, role: 'model', text: cleanDisplay},
            ]);
          } else {
            setMessages((prev) =>
              prev.map((m) => (m.id === modelId ? {...m, text: cleanDisplay} : m)),
            );
          }
        },
        controller.signal,
        handleValidatedActions,
        isMasterAdmin ? 'MASTER_ADMIN' : 'Admin',
      );
      if (!res.ok && !res.aborted && res.error) {
        setError(res.error);
      } else if (res.ok && !serverActionsReceived && rawAccumulated.includes('```assistant-actions')) {
        // Fallback client-side extraction if an older Worker build streamed the fenced block directly
        const fallback = extractAssistantActionBlock(rawAccumulated);
        if (fallback.length > 0) {
          const parsed: AssistantProposedAction[] = fallback
            .filter((x) => typeof x.type === 'string')
            .slice(0, 4)
            .map((x, idx) => {
              const type = String(x.type).toUpperCase() as AssistantProposedAction['type'];
              const safeSet = new Set([
                'DRAFT_OFFICIAL_LETTER',
                'OPEN_PENDING_APPROVALS',
                'RUN_TERM_READINESS_CHECK',
                'TRIGGER_CLOUD_SYNC',
                'SAVE_MEMORY_RULE',
                'NAVIGATE_VIEW',
              ]);
              return {
                id: `act-cli-${Date.now()}-${idx}`,
                type,
                riskLevel: safeSet.has(type) ? 'safe' : 'confirm',
                title: String(x.title || type.replace(/_/g, ' ')),
                summary: String(x.summary || ''),
                impact: String(x.impact || 'Runs inside your Admin workspace.'),
                params:
                  x.params && typeof x.params === 'object' && !Array.isArray(x.params)
                    ? (x.params as Record<string, unknown>)
                    : {},
              };
            });
          if (parsed.length > 0) {
            handleValidatedActions(parsed);
          }
        }
      }
    } finally {
      setAwaitingFirstChunk(false);
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runPrompt(input, messages);
  };

  const handleStarterChip = (chipText: string) => {
    if (streaming) return;
    void runPrompt(chipText, messages);
  };

  const handleRetry = () => {
    if (!lastPrompt || streaming) return;
    const lastIdx = messages.length - 1;
    const baseHistory =
      lastIdx >= 0 &&
      messages[lastIdx].role === 'user' &&
      messages[lastIdx].text === lastPrompt
        ? messages.slice(0, lastIdx)
        : messages;
    void runPrompt(lastPrompt, baseHistory);
  };

  const handleClear = () => {
    abortRef.current?.abort();
    setMessages([]);
    setInput('');
    setError('');
    setLastPrompt('');
    setActionResults({});
    setAwaitingFirstChunk(false);
    setStreaming(false);
    autoExecutedIdsRef.current.clear();
  };

  const handleMemoryFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemText.trim() || memorySaving) return;
    const res = await handleAddMemory(newMemCategory, newMemText);
    if (res.ok) setNewMemText('');
  };

  return (
    <section
      className={
        embedded
          ? 'flex flex-col flex-1 min-h-0'
          : 'bb-card rounded-2xl overflow-hidden border flex flex-col'
      }
      style={embedded ? undefined : {borderColor: 'var(--border-subtle)'}}
    >
      {/* Inline card header (AdminChatSheet renders its own navy modal header) */}
      {!embedded && (
        <div
          className="px-4 py-3 text-white flex items-center gap-2.5 shrink-0"
          style={{backgroundColor: '#0B2545'}}
        >
          <span
            className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
            style={{backgroundColor: 'rgba(217, 155, 38, 0.2)', color: '#F6C453'}}
          >
            <Sparkles className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-bold leading-tight truncate">Assistant</h2>
            <p className="text-[11px] leading-tight text-white/75 truncate">
              Admin Work Partner • Live School Co-Pilot
            </p>
          </div>
        </div>
      )}

      {/* Toolbar: Language pills + Set as Default + Chat/Memory tabs + Auto-Run toggle */}
      <div
        className="px-3 sm:px-4 py-2.5 border-b space-y-2 shrink-0"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--surface-card)',
        }}
      >
        {/* Row 1: EN/OM/AM pills + Set as Default + Clear */}
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
            <div
              role="group"
              aria-label="Response language"
              className="inline-flex items-center rounded-xl border p-0.5 shrink-0"
              style={{
                backgroundColor: 'var(--surface-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              {LANG_OPTIONS.map((opt) => {
                const active = language === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setLanguage(opt.id)}
                    aria-pressed={active}
                    aria-label={opt.aria}
                    className={`min-h-[40px] min-w-[42px] px-2 rounded-[10px] text-xs font-bold transition-colors ${
                      active ? 'bg-[#0B2545] text-white shadow-sm' : 'hover:bg-[var(--brand-soft)]'
                    }`}
                    style={active ? undefined : {color: 'var(--text-secondary)'}}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleSetDefaultLanguage}
              disabled={isCurrentLangDefault}
              aria-label={
                isCurrentLangDefault
                  ? 'Current language is saved as default'
                  : 'Set current language as default'
              }
              className={`min-h-[44px] px-2.5 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1 shrink-0 transition-colors ${
                isCurrentLangDefault
                  ? 'bg-[#D99B26]/15 border-[#D99B26] text-[#8A5D0A] dark:text-[#F6C453]'
                  : 'bg-[var(--surface-elevated)] border-[var(--border-subtle)] hover:border-[#0B2545]'
              }`}
            >
              {isCurrentLangDefault ? (
                <>
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>Default ✓</span>
                </>
              ) : (
                <>
                  <BookmarkCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>Set as Default</span>
                </>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={handleClear}
            disabled={messages.length === 0 && !error && !streaming}
            className="min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors hover:bg-[var(--brand-soft)] disabled:opacity-45 disabled:pointer-events-none"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--surface-elevated)',
              color: 'var(--text-secondary)',
            }}
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span>Clear</span>
          </button>
        </div>

        {/* Row 2: Chat | Memory & Rules tabs + Auto-Run Safe Actions toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Assistant sections"
            className="inline-flex items-center rounded-xl border p-0.5 shrink-0"
            style={{
              backgroundColor: 'var(--surface-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'chat'}
              onClick={() => setActiveTab('chat')}
              className={`min-h-[44px] px-3 rounded-[10px] text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                activeTab === 'chat' ? 'bg-[#0B2545] text-white' : ''
              }`}
              style={activeTab === 'chat' ? undefined : {color: 'var(--text-secondary)'}}
            >
              <MessageSquare className="w-3.5 h-3.5 shrink-0" />
              <span>Chat</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'memory'}
              onClick={() => setActiveTab('memory')}
              className={`min-h-[44px] px-3 rounded-[10px] text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                activeTab === 'memory' ? 'bg-[#0B2545] text-white' : ''
              }`}
              style={activeTab === 'memory' ? undefined : {color: 'var(--text-secondary)'}}
            >
              <BookOpen className="w-3.5 h-3.5 shrink-0" />
              <span>Memory &amp; Rules ({activeMemoryRules.length})</span>
            </button>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={autoRunSafe}
            onClick={handleToggleAutoRunSafe}
            className="min-h-[44px] px-2.5 rounded-xl border inline-flex items-center gap-1.5 text-[11px] font-bold transition-colors"
            style={{
              backgroundColor: autoRunSafe ? 'rgba(217, 155, 38, 0.14)' : 'var(--surface-elevated)',
              borderColor: autoRunSafe ? '#D99B26' : 'var(--border-subtle)',
              color: autoRunSafe ? '#0B2545' : 'var(--text-secondary)',
            }}
          >
            <Zap
              className="w-3.5 h-3.5 shrink-0"
              style={{color: autoRunSafe ? '#B97E10' : 'var(--text-muted)'}}
            />
            <span>Auto-Run Safe Actions</span>
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{backgroundColor: autoRunSafe ? '#15803D' : 'var(--border-strong)'}}
            />
          </button>
        </div>

        {/* Row 3: Compact expandable Privacy & Live Context Badge */}
        <div
          className="rounded-xl border overflow-hidden"
          style={{
            backgroundColor: 'rgba(11, 37, 69, 0.04)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <button
            type="button"
            onClick={() => setPrivacyOpen((v) => !v)}
            className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-[11px] font-semibold"
            style={{color: 'var(--text-primary)'}}
          >
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-[#15803D]" />
              <span className="truncate">
                Live School Context active • Zero PII sent externally
              </span>
            </span>
            {privacyOpen ? (
              <ChevronUp className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
            )}
          </button>
          {privacyOpen && (
            <div className="px-3 pb-2.5 flex flex-wrap gap-1.5">
              {privacyChips.map((chip) => (
                <span
                  key={chip}
                  className="px-2 py-0.5 rounded-full text-[10px] font-semibold border"
                  style={{
                    backgroundColor: 'var(--surface-card)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {chip}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Main Content Area: Chat OR Memory & Rules */}
      {activeTab === 'memory' ? (
        <div
          className="flex-1 overflow-y-auto px-3 sm:px-4 py-3 space-y-3 min-h-0"
          style={{backgroundColor: 'var(--surface-elevated)'}}
        >
          <form
            onSubmit={(e) => void handleMemoryFormSubmit(e)}
            className="rounded-2xl border p-3.5 space-y-2.5"
            style={{
              backgroundColor: 'var(--surface-card)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="text-xs font-bold" style={{color: 'var(--text-primary)'}}>
              Add School Rule, Goal, or Standing Preference
            </div>
            <div className="flex flex-wrap gap-1.5">
              {MEMORY_CATEGORIES.map((c) => {
                const active = newMemCategory === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setNewMemCategory(c.id)}
                    className={`min-h-[36px] px-3 rounded-lg text-[11px] font-bold border transition-colors ${
                      active ? 'bg-[#0B2545] text-white border-[#0B2545]' : ''
                    }`}
                    style={
                      active
                        ? undefined
                        : {
                            backgroundColor: 'var(--surface-elevated)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-secondary)',
                          }
                    }
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={newMemText}
                onChange={(e) => setNewMemText(e.target.value)}
                placeholder='e.g., Always draft parent notices in Afaan Oromo first'
                className="bb-input flex-1 min-w-0 rounded-xl px-3 py-2.5 text-[16px] placeholder:italic"
                style={{fontSize: '16px'}}
              />
              <button
                type="submit"
                disabled={!newMemText.trim() || memorySaving}
                className="min-h-[44px] px-4 rounded-xl bg-[#0B2545] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-45"
              >
                {memorySaving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                <span>Save Rule</span>
              </button>
            </div>
            <p className="text-[11px] leading-snug" style={{color: 'var(--text-muted)'}}>
              Saved across sessions &amp; devices. Never enter passwords, PINs, sync keys, phone numbers, or FIN/FAN IDs.
            </p>
          </form>

          {memoryError && (
            <div
              role="alert"
              className="rounded-xl border px-3 py-2 text-xs font-medium flex items-center gap-2"
              style={{
                backgroundColor: 'var(--status-danger-bg)',
                borderColor: 'var(--status-danger-border)',
                color: 'var(--status-danger-text)',
              }}
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{memoryError}</span>
            </div>
          )}

          {memoryLoading && memories.length === 0 ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs" style={{color: 'var(--text-muted)'}}>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading saved school rules...</span>
            </div>
          ) : memories.length === 0 ? (
            <div
              className="rounded-2xl border p-4 text-xs leading-relaxed space-y-1"
              style={{
                backgroundColor: 'var(--surface-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-muted)',
              }}
            >
              <div className="font-bold" style={{color: 'var(--text-primary)'}}>
                No saved rules yet
              </div>
              <p>
                Add ongoing instructions here or type &ldquo;Remember that pass mark is 50% across Grades 9–12&rdquo; in Chat.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {memories.map((item) => (
                <div
                  key={item.memoryId}
                  className="rounded-2xl border p-3 flex items-start justify-between gap-2.5"
                  style={{
                    backgroundColor: 'var(--surface-card)',
                    borderColor: item.isActive ? '#0B2545' : 'var(--border-subtle)',
                    opacity: item.isActive ? 1 : 0.72,
                  }}
                >
                  <div className="min-w-0 space-y-1 flex-1">
                    <span
                      className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold"
                      style={{
                        backgroundColor: 'rgba(217, 155, 38, 0.18)',
                        color: '#0B2545',
                      }}
                    >
                      {item.category}
                    </span>
                    <p
                      className="text-xs sm:text-sm leading-snug break-words"
                      style={{color: 'var(--text-primary)'}}
                    >
                      {item.content}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={item.isActive}
                      aria-label={`Toggle rule ${item.content}`}
                      onClick={() => void handleToggleMemory(item)}
                      className="relative inline-flex h-7 w-12 items-center rounded-full border transition-colors"
                      style={{
                        backgroundColor: item.isActive ? '#0B2545' : 'var(--border-strong)',
                        borderColor: item.isActive ? '#0B2545' : 'var(--border-strong)',
                      }}
                    >
                      <span
                        className={`inline-block h-5 w-5 rounded-full transition-transform ${
                          item.isActive ? 'translate-x-6 bg-[#D99B26]' : 'translate-x-1 bg-white'
                        }`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteMemory(item.memoryId)}
                      aria-label={`Delete rule ${item.content}`}
                      className="w-10 h-10 min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center hover:bg-red-50 text-[#B91C1C]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Scrollable message thread */}
          <div
            className={`flex-1 overflow-y-auto px-3 sm:px-4 py-3 space-y-3 ${
              embedded ? 'min-h-0' : 'min-h-[200px] max-h-[380px]'
            }`}
            style={{backgroundColor: 'var(--surface-elevated)'}}
          >
            {messages.length === 0 && !awaitingFirstChunk && !error ? (
              <div className="py-4 space-y-3">
                <p className="text-xs leading-relaxed" style={{color: 'var(--text-muted)'}}>
                  Ask for strategies, timetable fixes, official letters, or give direct commands like &ldquo;Draft an Afaan Oromo cooperation letter to Kore Woreda Education Office&rdquo; or &ldquo;Remember that...&rdquo;.
                </p>
                <div className="flex flex-wrap gap-2">
                  {STARTER_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => handleStarterChip(chip)}
                      className="min-h-[44px] px-3.5 py-2 rounded-full border text-xs font-semibold text-left transition-colors hover:border-[#0B2545] hover:bg-[var(--brand-soft)]"
                      style={{
                        backgroundColor: 'var(--surface-card)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm whitespace-pre-wrap leading-relaxed break-words ${
                      m.role === 'user' ? 'ml-6 sm:ml-10 font-medium' : 'mr-2 sm:mr-6 space-y-2.5'
                    }`}
                    style={
                      m.role === 'user'
                        ? {backgroundColor: '#0B2545', color: '#FFFFFF'}
                        : {
                            backgroundColor: 'var(--surface-card)',
                            border: '1px solid var(--border-subtle)',
                            color: 'var(--text-primary)',
                          }
                    }
                  >
                    <div>{m.text}</div>

                    {/* One-Click Action Cards */}
                    {m.role === 'model' && m.actions && m.actions.length > 0 && (
                      <div className="space-y-2 pt-1 whitespace-normal">
                        {m.actions.map((action) => {
                          const exec = actionResults[action.id];
                          const isBusy = runningActionId === action.id;
                          return (
                            <div
                              key={action.id}
                              className="rounded-xl border-2 p-3 space-y-2"
                              style={{
                                backgroundColor: '#F8FAFC',
                                borderColor: '#0B2545',
                              }}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-[#0B2545] leading-tight">
                                    {action.title}
                                  </div>
                                  <div className="text-[11px] text-slate-600 leading-snug mt-0.5">
                                    {action.summary}
                                  </div>
                                </div>
                                <span
                                  className="px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0"
                                  style={{
                                    backgroundColor:
                                      action.riskLevel === 'safe'
                                        ? 'rgba(21, 128, 61, 0.14)'
                                        : 'rgba(217, 155, 38, 0.25)',
                                    color:
                                      action.riskLevel === 'safe' ? '#166534' : '#0B2545',
                                  }}
                                >
                                  {action.riskLevel === 'safe' ? 'Safe' : 'Confirm'}
                                </span>
                              </div>

                              <div
                                className="rounded-lg px-2.5 py-1.5 text-[11px] font-medium border"
                                style={{
                                  backgroundColor: 'rgba(217, 155, 38, 0.1)',
                                  borderColor: 'rgba(217, 155, 38, 0.35)',
                                  color: '#0B2545',
                                }}
                              >
                                Target / Impact: {action.impact}
                              </div>

                              {exec?.status === 'done' ? (
                                <div className="space-y-1">
                                  <span
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-bold"
                                    style={{
                                      backgroundColor: 'rgba(21, 128, 61, 0.14)',
                                      color: '#166534',
                                    }}
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                    <span>Done • Executed at {exec.executedAtLabel}</span>
                                  </span>
                                  <p className="text-[11px] text-slate-700 leading-snug">
                                    {exec.message}
                                  </p>
                                </div>
                              ) : (
                                <div className="flex flex-col gap-1.5">
                                  {exec?.status === 'error' && (
                                    <div className="text-[11px] font-medium text-[#B91C1C]">
                                      {exec.message}
                                    </div>
                                  )}
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleExecuteAction(action)}
                                    className="w-full min-h-[44px] px-4 rounded-xl text-xs font-bold text-white inline-flex items-center justify-center gap-2 transition-colors hover:bg-[#0F315B] disabled:opacity-60"
                                    style={{
                                      backgroundColor: '#0B2545',
                                      borderBottom: '3px solid #D99B26',
                                    }}
                                  >
                                    {isBusy ? (
                                      <Loader2 className="w-4 h-4 animate-spin" />
                                    ) : (
                                      <Play className="w-3.5 h-3.5 fill-current" />
                                    )}
                                    <span>Execute Now (1-Click)</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}

                {awaitingFirstChunk && (
                  <div
                    role="status"
                    aria-label="Thinking"
                    className="inline-flex items-center gap-1.5 rounded-2xl px-4 py-3 border"
                    style={{
                      backgroundColor: 'var(--surface-card)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <span className="w-2 h-2 rounded-full bg-[#0B2545]/70 animate-bounce motion-reduce:animate-none [animation-delay:0ms]" />
                    <span className="w-2 h-2 rounded-full bg-[#D99B26] animate-bounce motion-reduce:animate-none [animation-delay:150ms]" />
                    <span className="w-2 h-2 rounded-full bg-[#0B2545]/70 animate-bounce motion-reduce:animate-none [animation-delay:300ms]" />
                  </div>
                )}
              </>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-xl border px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-medium"
                style={{
                  backgroundColor: 'var(--status-danger-bg)',
                  borderColor: 'var(--status-danger-border)',
                  color: 'var(--status-danger-text)',
                }}
              >
                <span className="min-w-0 flex-1 break-words">{error}</span>
                {lastPrompt && !streaming && (
                  <button
                    type="button"
                    onClick={handleRetry}
                    className="min-h-[36px] px-3 rounded-lg bg-[#0B2545] text-white text-xs font-bold inline-flex items-center gap-1 shrink-0 hover:bg-[#0F315B]"
                  >
                    <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                    <span>Retry</span>
                  </button>
                )}
              </div>
            )}

            <div ref={threadEndRef} />
          </div>

          {/* Composer bar */}
          <form
            onSubmit={handleSubmit}
            className="px-3 sm:px-4 py-2.5 border-t flex items-end gap-2 shrink-0 pb-safe"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--surface-card)',
            }}
          >
            <textarea
              ref={textareaRef}
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void runPrompt(input, messages);
                }
              }}
              placeholder="Ask a question or give a command..."
              className="bb-input flex-1 min-w-0 rounded-2xl px-3.5 py-2.5 text-[16px] leading-snug resize-none overflow-y-auto placeholder:italic placeholder:text-[var(--text-muted)]"
              style={{fontSize: '16px'}}
            />
            {streaming ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                aria-label="Stop generating"
                title="Stop"
                className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-white bg-[#B91C1C] hover:bg-[#991B1B] inline-flex items-center justify-center shrink-0 transition-colors"
              >
                <Square className="w-4 h-4 fill-current" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                aria-label="Send message"
                title="Send"
                className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-white inline-flex items-center justify-center shrink-0 transition-colors disabled:opacity-45 disabled:pointer-events-none hover:bg-[#0F315B]"
                style={{backgroundColor: '#0B2545'}}
              >
                <Send className="w-4 h-4" />
              </button>
            )}
          </form>
        </>
      )}
    </section>
  );
};
