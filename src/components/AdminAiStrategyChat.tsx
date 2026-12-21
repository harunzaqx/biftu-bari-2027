import React, {useEffect, useRef, useState} from 'react';
import {Loader2, Send, Sparkles, Square, Trash2} from 'lucide-react';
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

export const AdminAiStrategyChat: React.FC = () => {
  const {snapshot, settings, session, isAdmin} = useSchool();
  const [language, setLanguage] = useState<AdminAiLanguage>('om');
  const [includeSnapshot, setIncludeSnapshot] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  // Clear ephemeral chat history on lock, sign out, or role change
  useEffect(() => {
    if (!session.isUnlocked || !isAdmin) {
      abortRef.current?.abort();
      setMessages([]);
      setInput('');
      setError('');
      setIncludeSnapshot(false);
      setStreaming(false);
    }
  }, [session.isUnlocked, isAdmin]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  if (!isAdmin) return null;

  const buildAnonymousSnapshot = () => {
    const activeStudents = snapshot.students.filter((s) => !s.deletedAt);
    const activeTeachers = snapshot.teachers.filter((t) => !t.deletedAt);
    const byGrade: Record<string, number> = {};
    for (const s of activeStudents) {
      const k = `Grade ${s.grade}`;
      byGrade[k] = (byGrade[k] || 0) + 1;
    }
    return {
      academicYearEc: settings.academicYear,
      totalActiveStudents: activeStudents.length,
      totalActiveTeachers: activeTeachers.length,
      totalSections: snapshot.classFolders.length,
      gradeCounts: byGrade,
      note: 'Strictly aggregate counts; zero student, teacher, or contact PII.',
    };
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = input.trim();
    if (!prompt || streaming) return;
    setError('');
    setInput('');

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: prompt,
    };
    const modelId = `m-${Date.now() + 1}`;
    const nextHistory = [...messages, userMsg];
    setMessages([...nextHistory, {id: modelId, role: 'model', text: ''}]);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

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
          setMessages((prev) =>
            prev.map((m) => (m.id === modelId ? {...m, text: m.text + delta} : m)),
          );
        },
        controller.signal,
      );
      if (!res.ok && res.error) {
        setError(res.error);
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  return (
    <section
      className="bb-card rounded-2xl p-4 sm:p-5 space-y-4 border"
      style={{borderColor: 'var(--border-subtle)'}}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold flex items-center gap-2" style={{color: 'var(--brand-primary)'}}>
            <Sparkles className="w-4 h-4" style={{color: 'var(--brand-accent)'}} />
            <span>Admin AI Strategy Chat (Zero PII)</span>
          </h2>
          <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
            Session-only planning chat. History clears automatically on Lock or Sign Out.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Response language"
            value={language}
            onChange={(e) => setLanguage(e.target.value as AdminAiLanguage)}
            className="bb-input text-xs min-h-[40px]"
          >
            <option value="om">Afaan Oromo (Default)</option>
            <option value="am">Amharic</option>
            <option value="en">English</option>
          </select>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                abortRef.current?.abort();
                setMessages([]);
                setError('');
              }}
              className="bb-btn-secondary min-h-[40px] px-3 text-xs inline-flex items-center gap-1"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      <label
        className="flex items-center gap-2.5 px-3 py-2 rounded-xl border min-h-[44px] cursor-pointer select-none"
        style={{
          backgroundColor: 'var(--surface-elevated)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <input
          type="checkbox"
          checked={includeSnapshot}
          onChange={(e) => setIncludeSnapshot(e.target.checked)}
          className="w-4 h-4 rounded accent-[#0B3B8C]"
        />
        <span className="text-xs font-semibold">
          Include Anonymous School Snapshot
        </span>
        <span className="text-[11px]" style={{color: 'var(--text-muted)'}}>
          (OFF by default — aggregate headcounts only, never names/IDs/phones)
        </span>
      </label>

      <div
        className="rounded-xl border p-3.5 min-h-[180px] max-h-[380px] overflow-y-auto space-y-3"
        style={{
          backgroundColor: 'var(--surface-elevated)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {messages.length === 0 ? (
          <p className="text-xs italic" style={{color: 'var(--text-muted)'}}>
            Ask for scheduling strategies, exam preparation plans, or administrative drafting tips.
          </p>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`rounded-xl px-3.5 py-2.5 text-xs sm:text-sm whitespace-pre-wrap leading-relaxed ${
                m.role === 'user' ? 'ml-6 font-medium' : 'mr-6'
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
              {m.text || (streaming && m.role === 'model' ? 'Thinking...' : '')}
            </div>
          ))
        )}
      </div>

      {error && (
        <div
          className="px-3 py-2 rounded-xl border text-xs font-medium"
          style={{
            backgroundColor: 'var(--status-danger-bg)',
            borderColor: 'var(--status-danger-border)',
            color: 'var(--status-danger-text)',
          }}
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSend} className="flex items-end gap-2">
        <textarea
          rows={2}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask a school leadership or planning question..."
          className="bb-input flex-1 text-[16px] placeholder:italic placeholder:text-[var(--text-muted)]"
        />
        {streaming ? (
          <button
            type="button"
            onClick={() => abortRef.current?.abort()}
            className="min-h-[48px] px-4 rounded-xl text-xs font-bold text-white bg-[#B91C1C] inline-flex items-center gap-1.5 shrink-0"
          >
            <Square className="w-3.5 h-3.5" />
            <span>Stop</span>
          </button>
        ) : (
          <button
            type="submit"
            disabled={!input.trim()}
            className="min-h-[48px] px-4 rounded-xl text-xs font-bold text-white inline-flex items-center gap-1.5 shrink-0 disabled:opacity-60"
            style={{backgroundColor: '#0B2545'}}
          >
            {streaming ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            <span>Send</span>
          </button>
        )}
      </form>
    </section>
  );
};
