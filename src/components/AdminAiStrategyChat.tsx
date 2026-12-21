import React, {useEffect, useRef, useState} from 'react';
import {RotateCcw, Send, Sparkles, Square, Trash2} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {
  streamAdminAiChat,
  type AdminAiLanguage,
} from '../services/adminToolsService';

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
}

const LANG_OPTIONS: Array<{id: AdminAiLanguage; label: string; aria: string}> = [
  {id: 'en', label: 'EN', aria: 'English'},
  {id: 'om', label: 'OM', aria: 'Afaan Oromo'},
  {id: 'am', label: 'AM', aria: 'Amharic'},
];

const STARTER_CHIPS: string[] = [
  'Improve Grade 12 pass rates',
  'Balance teacher periods',
  'Draft parent outreach in Afaan Oromo',
];

interface AdminAiStrategyChatProps {
  /** When true, fills parent flex container without duplicate card border/header (used inside AdminChatSheet). */
  embedded?: boolean;
}

export const AdminAiStrategyChat: React.FC<AdminAiStrategyChatProps> = ({
  embedded = false,
}) => {
  const {snapshot, settings, session, isAdmin} = useSchool();
  const [language, setLanguage] = useState<AdminAiLanguage>('om');
  const [includeSnapshot, setIncludeSnapshot] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [awaitingFirstChunk, setAwaitingFirstChunk] = useState(false);
  const [error, setError] = useState('');
  const [lastPrompt, setLastPrompt] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);

  // Clear ephemeral chat history automatically on Lock Workspace, Sign Out, or role change
  useEffect(() => {
    if (!session.isUnlocked || !isAdmin) {
      abortRef.current?.abort();
      setMessages([]);
      setInput('');
      setError('');
      setLastPrompt('');
      setIncludeSnapshot(false);
      setStreaming(false);
      setAwaitingFirstChunk(false);
    }
  }, [session.isUnlocked, isAdmin]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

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
    threadEndRef.current?.scrollIntoView({behavior: 'smooth', block: 'end'});
  }, [messages, awaitingFirstChunk, error]);

  if (!isAdmin || !session.isUnlocked) return null;

  // Strictly aggregate headcounts only — zero PII ever leaves the browser
  const buildAnonymousSnapshot = () => {
    const activeStudents = snapshot.students.filter(
      (s) => !s.deletedAt && s.registrationStatus === 'Active',
    );
    const activeTeachers = snapshot.teachers.filter(
      (t) => !t.deletedAt && t.registrationStatus === 'Active',
    );
    const femaleCount = activeStudents.filter((s) => s.gender === 'Female').length;
    const byGradeMap = new Map<number, {total: number; male: number; female: number}>();
    for (const s of activeStudents) {
      const entry = byGradeMap.get(s.grade) || {total: 0, male: 0, female: 0};
      entry.total += 1;
      if (s.gender === 'Female') entry.female += 1;
      else entry.male += 1;
      byGradeMap.set(s.grade, entry);
    }
    const byGrade = Array.from(byGradeMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([grade, stats]) => ({
        grade: `Grade ${grade}`,
        total: stats.total,
        male: stats.male,
        female: stats.female,
      }));
    return {
      totalActive: activeStudents.length,
      femalePct:
        activeStudents.length > 0
          ? Number(((femaleCount / activeStudents.length) * 100).toFixed(1))
          : 0,
      totalTeachers: activeTeachers.length,
      totalFolders: snapshot.classFolders.length,
      byGrade,
    };
  };

  const runPrompt = async (rawPrompt: string, baseHistory: ChatMessage[]) => {
    const prompt = rawPrompt.trim();
    if (!prompt || streaming) return;

    setError('');
    setLastPrompt(prompt);
    setInput('');

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: prompt,
    };
    const modelId = `m-${Date.now() + 1}`;
    const nextHistory = [...baseHistory, userMsg];
    setMessages(nextHistory);
    setStreaming(true);
    setAwaitingFirstChunk(true);

    const controller = new AbortController();
    abortRef.current = controller;
    let receivedAnyChunk = false;

    try {
      const res = await streamAdminAiChat(
        settings.cloudSync,
        settings.deviceId,
        {
          language,
          messages: nextHistory.map((m) => ({role: m.role, text: m.text})),
          ...(includeSnapshot ? {snapshot: buildAnonymousSnapshot()} : {}),
        },
        (delta) => {
          if (!delta) return;
          if (!receivedAnyChunk) {
            receivedAnyChunk = true;
            setAwaitingFirstChunk(false);
            setMessages((prev) => [
              ...prev,
              {id: modelId, role: 'model', text: delta},
            ]);
          } else {
            setMessages((prev) =>
              prev.map((m) => (m.id === modelId ? {...m, text: m.text + delta} : m)),
            );
          }
        },
        controller.signal,
      );
      if (!res.ok && !res.aborted && res.error) {
        setError(res.error);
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
    // Drop the trailing failed user message so Retry does not duplicate it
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
    setAwaitingFirstChunk(false);
    setStreaming(false);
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
            <h2 className="text-sm font-bold leading-tight truncate">
              Admin Thinking Partner
            </h2>
            <p className="text-[11px] leading-tight text-white/75 truncate">
              Zero PII • Session-only
            </p>
          </div>
        </div>
      )}

      {/* Compact toolbar row: segmented EN/OM/AM pills + Clear, plus single-row snapshot toggle */}
      <div
        className="px-3 sm:px-4 py-2.5 border-b space-y-2 shrink-0"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--surface-card)',
        }}
      >
        <div className="flex items-center justify-between gap-2 min-w-0">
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
                  className={`min-h-[40px] min-w-[44px] px-2.5 rounded-[10px] text-xs font-bold transition-colors ${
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

        <button
          type="button"
          role="switch"
          aria-checked={includeSnapshot}
          onClick={() => setIncludeSnapshot((v) => !v)}
          className="w-full min-h-[44px] px-3 rounded-xl border flex items-center justify-between gap-2 text-left transition-colors"
          style={{
            backgroundColor: includeSnapshot
              ? 'rgba(11, 37, 69, 0.06)'
              : 'var(--surface-elevated)',
            borderColor: includeSnapshot ? '#0B2545' : 'var(--border-subtle)',
          }}
        >
          <span className="text-xs font-semibold truncate min-w-0" style={{color: 'var(--text-primary)'}}>
            Include Anonymous School Snapshot
          </span>
          <span
            aria-hidden="true"
            className="relative w-10 h-6 rounded-full transition-colors shrink-0 p-0.5"
            style={{
              backgroundColor: includeSnapshot ? '#0B2545' : 'var(--border-strong)',
            }}
          >
            <span
              className={`block w-5 h-5 rounded-full transition-transform motion-reduce:transition-none ${
                includeSnapshot ? 'translate-x-4 bg-[#D99B26]' : 'translate-x-0 bg-white'
              }`}
            />
          </span>
        </button>
      </div>

      {/* Scrollable message thread */}
      <div
        className={`flex-1 overflow-y-auto px-3 sm:px-4 py-3 space-y-2.5 ${
          embedded ? 'min-h-0' : 'min-h-[200px] max-h-[380px]'
        }`}
        style={{backgroundColor: 'var(--surface-elevated)'}}
      >
        {messages.length === 0 && !awaitingFirstChunk && !error ? (
          <div className="py-4 space-y-3">
            <p className="text-xs leading-relaxed" style={{color: 'var(--text-muted)'}}>
              Ask for planning strategies, timetable ideas, or drafts in EN, OM, or AM. No personal records leave this browser.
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
                  m.role === 'user' ? 'ml-6 sm:ml-10 font-medium' : 'mr-4 sm:mr-10'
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
                {m.text}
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

      {/* Composer bar (320px–430px safe, zero horizontal clipping) */}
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
          placeholder="Ask a school planning question..."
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
    </section>
  );
};
