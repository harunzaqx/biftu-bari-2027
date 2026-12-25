import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  CheckCircle2,
  Copy,
  Loader2,
  Megaphone,
  MessageCircle,
  MessageSquare,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {
  deleteAdminAnnouncement,
  fetchAdminAnnouncements,
  sendAdminAnnouncement,
} from '../services/learningHubService';
import type {AdminAnnouncementItem} from '../types/school';

type AnnouncementChannel = 'PORTAL' | 'TELEGRAM' | 'WHATSAPP' | 'SMS';

interface RecipientContact {
  key: string;
  name: string;
  roleLabel: string;
  core9: string;
  displayPhone: string;
}

function normalizeEthiopianCore9(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('251')) {
    return digits.slice(3);
  }
  if (digits.length === 10 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  if (digits.length === 9) {
    return digits;
  }
  return null;
}

interface AnnouncementsHubModalProps {
  onClose: () => void;
}

export const AnnouncementsHubModal: React.FC<AnnouncementsHubModalProps> = ({onClose}) => {
  const {settings, snapshot, isAdmin, session, showToast} = useSchool();

  const [items, setItems] = useState<AdminAnnouncementItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [dispatchInfo, setDispatchInfo] = useState<string[]>([]);

  const [audienceGroup, setAudienceGroup] = useState<'STAFF' | 'STUDENTS' | 'BOTH'>('STAFF');
  const [staffScope, setStaffScope] = useState<'ALL_STAFF' | 'ALL_TEACHERS' | 'HOMEROOM_ONLY' | 'SELECTED_STAFF'>('ALL_STAFF');
  const [studentScope, setStudentScope] = useState<'ALL_STUDENTS' | 'CLASS_MONITORS' | 'SELECTED_SECTIONS'>('ALL_STUDENTS');
  const [selectedTeacherIds, setSelectedTeacherIds] = useState<string[]>([]);
  const [selectedSectionIds, setSelectedSectionIds] = useState<string[]>([]);
  const [priority, setPriority] = useState<'NORMAL' | 'URGENT'>('NORMAL');
  const [title, setTitle] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [channels, setChannels] = useState<AnnouncementChannel[]>(['PORTAL']);
  const [showDirectInbox, setShowDirectInbox] = useState(false);
  const [sentInboxMap, setSentInboxMap] = useState<
    Record<string, {whatsapp?: boolean; telegram?: boolean}>
  >({});

  const activeTeachers = useMemo(
    () => snapshot.teachers.filter((t) => !t.deletedAt && t.registrationStatus === 'Active'),
    [snapshot.teachers],
  );
  const activeFolders = useMemo(() => snapshot.classFolders, [snapshot.classFolders]);
  const folderLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of activeFolders) map.set(f.id, f.label);
    return map;
  }, [activeFolders]);

  const recipientContacts = useMemo<RecipientContact[]>(() => {
    const seen = new Map<string, RecipientContact>();
    if (audienceGroup === 'STAFF' || audienceGroup === 'BOTH') {
      activeTeachers.forEach((t) => {
        if (staffScope === 'HOMEROOM_ONLY' && !t.homeroomFolderId) return;
        if (staffScope === 'SELECTED_STAFF' && !selectedTeacherIds.includes(t.id)) return;
        const core9 =
          normalizeEthiopianCore9(t.phone) ||
          normalizeEthiopianCore9(t.emergencyContactNumber);
        if (!core9 || seen.has(core9)) return;
        const homeroomLabel = t.homeroomFolderId
          ? folderLabelMap.get(t.homeroomFolderId) || ''
          : '';
        seen.set(core9, {
          key: core9,
          name: t.fullName || 'Teacher',
          roleLabel: homeroomLabel ? `Teacher • Homeroom ${homeroomLabel}` : 'Teacher',
          core9,
          displayPhone: `+251 ${core9}`,
        });
      });
    }
    if (audienceGroup === 'STUDENTS' || audienceGroup === 'BOTH') {
      snapshot.students
        .filter((s) => !s.deletedAt && s.registrationStatus === 'Active')
        .forEach((s) => {
          if (studentScope === 'CLASS_MONITORS' && !s.isMonitor) return;
          if (studentScope === 'SELECTED_SECTIONS' && !selectedSectionIds.includes(s.folderId)) return;
          const core9 =
            normalizeEthiopianCore9(s.phone) ||
            normalizeEthiopianCore9(s.emergencyContactNumber);
          if (!core9 || seen.has(core9)) return;
          const sectionLabel = folderLabelMap.get(s.folderId) || `${s.grade}${s.section}`;
          seen.set(core9, {
            key: core9,
            name: s.fullName || 'Student',
            roleLabel: s.isMonitor
              ? `Class Monitor • ${sectionLabel}`
              : `Student • ${sectionLabel}`,
            core9,
            displayPhone: `+251 ${core9}`,
          });
        });
    }
    return Array.from(seen.values());
  }, [
    audienceGroup,
    staffScope,
    studentScope,
    selectedTeacherIds,
    selectedSectionIds,
    activeTeachers,
    snapshot.students,
    folderLabelMap,
  ]);

  const smsPhones = useMemo(
    () => recipientContacts.map((r) => `0${r.core9}`),
    [recipientContacts],
  );

  const loadList = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    const res = await fetchAdminAnnouncements(settings.cloudSync, settings.deviceId);
    if (!res.ok) {
      setErrorMsg(res.error || 'Could not load announcements.');
      setItems([]);
    } else {
      setItems(res.announcements);
    }
    setLoading(false);
  }, [settings.cloudSync, settings.deviceId]);

  useEffect(() => {
    if (isAdmin) void loadList();
  }, [isAdmin, loadList]);

  if (!isAdmin) return null;

  const toggleChannel = (ch: AnnouncementChannel) => {
    setChannels((prev) => {
      const exists = prev.includes(ch);
      if (exists) {
        return prev.length > 1 ? prev.filter((x) => x !== ch) : prev;
      }
      if (ch === 'WHATSAPP') setShowDirectInbox(true);
      return [...prev, ch];
    });
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setDispatchInfo([]);
    if (!title.trim() || !bodyText.trim()) {
      setErrorMsg('Title and message are required.');
      return;
    }
    setSending(true);
    try {
      const res = await sendAdminAnnouncement(settings.cloudSync, settings.deviceId, {
        authorAccountId: session.accountId || 'admin',
        authorName: session.displayName || session.username || 'School Admin',
        audienceGroup,
        staffScope: audienceGroup === 'STUDENTS' ? undefined : staffScope,
        targetTeacherIds: staffScope === 'SELECTED_STAFF' ? selectedTeacherIds : [],
        studentScope: audienceGroup === 'STAFF' ? undefined : studentScope,
        targetSectionIds: studentScope === 'SELECTED_SECTIONS' ? selectedSectionIds : [],
        priority,
        title: title.trim(),
        bodyText: bodyText.trim(),
        channels,
        smsRecipients: channels.includes('SMS') ? smsPhones : [],
      });
      if (!res.ok) {
        setErrorMsg(res.error || 'Could not send announcement.');
        return;
      }
      if (res.dispatchNotes?.length) setDispatchInfo(res.dispatchNotes);
      showToast('Announcement sent.');
      setTitle('');
      setBodyText('');
      await loadList();
    } finally {
      setSending(false);
    }
  };

  const handleCopySmsFallback = async () => {
    const text = `${title ? `${title}\n` : ''}${bodyText}\n— ${settings.schoolName}`;
    try {
      await navigator.clipboard.writeText(text);
      showToast('Announcement text copied for SMS / Telegram.');
    } catch {
      showToast('Could not copy automatically.');
    }
  };

  const handleDelete = async (id: string) => {
    const res = await deleteAdminAnnouncement(settings.cloudSync, settings.deviceId, id);
    if (!res.ok) {
      setErrorMsg(res.error || 'Failed to delete announcement.');
      return;
    }
    setItems((prev) => prev.filter((x) => x.announcementId !== id));
    showToast('Moved to 7-day Recycle Bin.');
  };

  const formattedNoticeText = `${priority === 'URGENT' ? '🚨 URGENT\n' : '📢 SCHOOL NOTICE\n'}${title.trim() ? `${title.trim()}\n\n` : ''}${bodyText.trim()}\n\n— ${settings.schoolName || 'Biftu Bari Secondary School'}`;
  const encodedNoticeText = encodeURIComponent(formattedNoticeText);

  const markInboxSent = (key: string, platform: 'whatsapp' | 'telegram') => {
    setSentInboxMap((prev) => ({
      ...prev,
      [key]: {...prev[key], [platform]: true},
    }));
  };

  const nextUnsentWhatsappRecipient = recipientContacts.find(
    (r) => !sentInboxMap[r.key]?.whatsapp,
  );
  const sentWaCount = recipientContacts.filter(
    (r) => sentInboxMap[r.key]?.whatsapp,
  ).length;

  const smsHref =
    smsPhones.length > 0
      ? `sms:${smsPhones.slice(0, 50).join(',')}?body=${encodeURIComponent(`${title ? `${title}: ` : ''}${bodyText}`)}`
      : '';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Multi-Audience Announcements"
      onClick={onClose}
    >
      <div
        className="bb-card w-full max-w-4xl max-h-[92dvh] rounded-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-4 sm:px-6 py-3.5 border-b flex items-center justify-between gap-2 shrink-0"
          style={{borderColor: 'var(--border-subtle)'}}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Megaphone className="w-5 h-5 shrink-0" style={{color: 'var(--brand-primary)'}} />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold truncate">Announcements &amp; Broadcasts</h2>
              <p className="text-[11px] truncate" style={{color: 'var(--text-muted)'}}>
                Reach staff, class monitors, students, or sections across portal, Telegram, WhatsApp &amp; SMS
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          <form onSubmit={handleSend} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Audience</label>
                <select
                  value={audienceGroup}
                  onChange={(e) => setAudienceGroup(e.target.value as 'STAFF' | 'STUDENTS' | 'BOTH')}
                  className="bb-input w-full text-xs sm:text-sm"
                >
                  <option value="STAFF">Teachers &amp; Staff</option>
                  <option value="STUDENTS">Students &amp; Monitors</option>
                  <option value="BOTH">Both Staff &amp; Students</option>
                </select>
              </div>
              {(audienceGroup === 'STAFF' || audienceGroup === 'BOTH') && (
                <div>
                  <label className="block text-xs font-semibold mb-1">Staff Scope</label>
                  <select
                    value={staffScope}
                    onChange={(e) =>
                      setStaffScope(e.target.value as typeof staffScope)
                    }
                    className="bb-input w-full text-xs sm:text-sm"
                  >
                    <option value="ALL_STAFF">All Teachers &amp; Staff</option>
                    <option value="ALL_TEACHERS">All Teachers</option>
                    <option value="HOMEROOM_ONLY">Homeroom Teachers Only</option>
                    <option value="SELECTED_STAFF">Selected Staff</option>
                  </select>
                </div>
              )}
              {(audienceGroup === 'STUDENTS' || audienceGroup === 'BOTH') && (
                <div>
                  <label className="block text-xs font-semibold mb-1">Student Scope</label>
                  <select
                    value={studentScope}
                    onChange={(e) =>
                      setStudentScope(e.target.value as typeof studentScope)
                    }
                    className="bb-input w-full text-xs sm:text-sm"
                  >
                    <option value="ALL_STUDENTS">All Active Students</option>
                    <option value="CLASS_MONITORS">Class Monitors Only</option>
                    <option value="SELECTED_SECTIONS">Selected Sections</option>
                  </select>
                </div>
              )}
            </div>

            {staffScope === 'SELECTED_STAFF' && (audienceGroup === 'STAFF' || audienceGroup === 'BOTH') && (
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                {activeTeachers.map((t) => {
                  const active = selectedTeacherIds.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() =>
                        setSelectedTeacherIds((prev) =>
                          prev.includes(t.id) ? prev.filter((x) => x !== t.id) : [...prev, t.id],
                        )
                      }
                      className="min-h-[32px] px-2.5 rounded-lg text-xs border"
                      style={
                        active
                          ? {backgroundColor: 'var(--brand-soft)', color: 'var(--brand-primary)', borderColor: 'var(--brand-primary)'}
                          : {borderColor: 'var(--border-subtle)'}
                      }
                    >
                      {t.fullName}
                    </button>
                  );
                })}
              </div>
            )}

            {studentScope === 'SELECTED_SECTIONS' && (audienceGroup === 'STUDENTS' || audienceGroup === 'BOTH') && (
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                {activeFolders.map((f) => {
                  const active = selectedSectionIds.includes(f.id);
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() =>
                        setSelectedSectionIds((prev) =>
                          prev.includes(f.id) ? prev.filter((x) => x !== f.id) : [...prev, f.id],
                        )
                      }
                      className="min-h-[32px] px-2.5 rounded-lg text-xs border"
                      style={
                        active
                          ? {backgroundColor: 'var(--brand-soft)', color: 'var(--brand-primary)', borderColor: 'var(--brand-primary)'}
                          : {borderColor: 'var(--border-subtle)'}
                      }
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="sm:col-span-3">
                <label className="block text-xs font-semibold mb-1">Title</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Semester 1 Grade Submission Reminder"
                  className="bb-input w-full text-[16px] sm:text-sm"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Priority</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as 'NORMAL' | 'URGENT')}
                  className="bb-input w-full text-xs sm:text-sm"
                >
                  <option value="NORMAL">Normal</option>
                  <option value="URGENT">Urgent</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Message</label>
              <textarea
                value={bodyText}
                onChange={(e) => setBodyText(e.target.value)}
                rows={3}
                placeholder="Write a clear, concise school notice..."
                className="bb-input w-full text-[16px] sm:text-sm py-2"
                required
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {(['PORTAL', 'TELEGRAM', 'WHATSAPP', 'SMS'] as const).map((ch) => {
                  const active = channels.includes(ch);
                  return (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => toggleChannel(ch)}
                      className="min-h-[38px] px-3 rounded-xl text-xs font-semibold border"
                      style={
                        active
                          ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF', borderColor: 'var(--brand-primary)'}
                          : {borderColor: 'var(--border-subtle)'}
                      }
                    >
                      {ch === 'PORTAL'
                        ? 'In-App Portal'
                        : ch === 'TELEGRAM'
                          ? 'Telegram'
                          : ch === 'WHATSAPP'
                            ? 'WhatsApp'
                            : 'SMS'}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopySmsFallback()}
                  className="bb-btn-secondary min-h-[42px] px-3 inline-flex items-center gap-1.5 text-xs font-semibold"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowDirectInbox((prev) => !prev)}
                  className="bb-btn-secondary min-h-[42px] px-3 inline-flex items-center gap-1.5 text-xs font-semibold"
                  style={
                    showDirectInbox
                      ? {borderColor: 'var(--brand-primary)', color: 'var(--brand-primary)', backgroundColor: 'var(--brand-soft)'}
                      : undefined
                  }
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Direct Inboxes ({recipientContacts.length})</span>
                </button>
                {smsHref && (
                  <a
                    href={smsHref}
                    className="bb-btn-secondary min-h-[42px] px-3 inline-flex items-center gap-1.5 text-xs font-semibold"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>Open SMS ({smsPhones.length})</span>
                  </a>
                )}
                <button
                  type="submit"
                  disabled={sending}
                  className="bb-btn-primary min-h-[44px] px-5 inline-flex items-center gap-2 text-xs font-bold"
                >
                  {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  <span>{sending ? 'Sending...' : 'Send Notice'}</span>
                </button>
              </div>
            </div>

            {showDirectInbox && (
              <div
                className="rounded-xl border p-3.5 space-y-3"
                style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold">
                      Direct Personal Inboxes ({sentWaCount}/{recipientContacts.length} WhatsApp clicked)
                    </div>
                    <p className="text-[11px]" style={{color: 'var(--text-muted)'}}>
                      Send individually to each person&apos;s WhatsApp or Telegram inbox pre-filled with your message.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {nextUnsentWhatsappRecipient && (
                      <a
                        href={`https://wa.me/251${nextUnsentWhatsappRecipient.core9}?text=${encodedNoticeText}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => markInboxSent(nextUnsentWhatsappRecipient.key, 'whatsapp')}
                        className="min-h-[36px] px-3 rounded-lg text-xs font-semibold bg-emerald-700 text-white hover:bg-emerald-800 inline-flex items-center gap-1.5"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>Send Next Unsent (WhatsApp)</span>
                      </a>
                    )}
                    {Object.keys(sentInboxMap).length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSentInboxMap({})}
                        className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium border hover:bg-[var(--brand-soft)]"
                        style={{borderColor: 'var(--border-subtle)'}}
                      >
                        Reset Marks
                      </button>
                    )}
                  </div>
                </div>

                {recipientContacts.length === 0 ? (
                  <p className="text-xs py-2" style={{color: 'var(--text-muted)'}}>
                    No valid Ethiopian phone numbers found for the selected audience.
                  </p>
                ) : (
                  <div className="max-h-60 overflow-y-auto divide-y rounded-lg border" style={{borderColor: 'var(--border-subtle)'}}>
                    {recipientContacts.map((r) => {
                      const status = sentInboxMap[r.key];
                      const isSent = Boolean(status?.whatsapp || status?.telegram);
                      return (
                        <div
                          key={r.key}
                          className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                          style={{borderColor: 'var(--border-subtle)'}}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold truncate">{r.name}</span>
                              {isSent && (
                                <span
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold"
                                  style={{
                                    backgroundColor: 'var(--status-success-bg)',
                                    color: 'var(--status-success-text)',
                                  }}
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  Sent
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] truncate" style={{color: 'var(--text-muted)'}}>
                              {r.roleLabel} · {r.displayPhone}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <a
                              href={`https://wa.me/251${r.core9}?text=${encodedNoticeText}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => markInboxSent(r.key, 'whatsapp')}
                              className="min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold border border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 inline-flex items-center gap-1"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>WhatsApp</span>
                            </a>
                            <a
                              href={`https://t.me/+251${r.core9}?text=${encodedNoticeText}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => markInboxSent(r.key, 'telegram')}
                              className="min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold border hover:bg-[var(--brand-soft)] inline-flex items-center gap-1"
                              style={{borderColor: 'var(--border-subtle)', color: 'var(--brand-primary)'}}
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>Telegram</span>
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {errorMsg && (
              <p className="text-xs font-medium" role="alert" style={{color: 'var(--status-danger-text)'}}>
                {errorMsg}
              </p>
            )}
            {dispatchInfo.length > 0 && (
              <div className="rounded-xl border p-3 text-xs space-y-0.5" style={{backgroundColor: 'var(--brand-soft)', borderColor: 'var(--border-subtle)'}}>
                {dispatchInfo.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </div>
            )}
          </form>

          <div className="pt-4 border-t space-y-3" style={{borderColor: 'var(--border-subtle)'}}>
            <h3 className="text-xs font-bold uppercase tracking-wider" style={{color: 'var(--text-muted)'}}>
              Sent Notices ({items.length})
            </h3>
            {loading ? (
              <div className="py-6 flex items-center justify-center gap-2 text-xs" style={{color: 'var(--text-muted)'}}>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Loading sent notices...</span>
              </div>
            ) : items.length === 0 ? (
              <p className="text-xs py-4" style={{color: 'var(--text-muted)'}}>No announcements sent yet.</p>
            ) : (
              <div className="space-y-2.5">
                {items.map((a) => (
                  <div
                    key={a.announcementId}
                    className="rounded-xl border p-3.5 flex items-start justify-between gap-3"
                    style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span
                          className="px-2 py-0.5 rounded-full font-semibold"
                          style={{
                            backgroundColor: a.priority === 'URGENT' ? 'var(--status-danger-bg)' : 'var(--brand-soft)',
                            color: a.priority === 'URGENT' ? 'var(--status-danger-text)' : 'var(--brand-primary)',
                          }}
                        >
                          {a.priority}
                        </span>
                        <span className="font-semibold">{a.audienceGroup}</span>
                        {a.channelsSent?.length ? (
                          <span style={{color: 'var(--text-muted)'}}>· {a.channelsSent.join(', ')}</span>
                        ) : null}
                      </div>
                      <div className="text-sm font-bold break-words">{a.title}</div>
                      <p className="text-xs whitespace-pre-wrap" style={{color: 'var(--text-secondary)'}}>
                        {a.bodyText}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDelete(a.announcementId)}
                      aria-label={`Delete ${a.title}`}
                      className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg hover:bg-red-500/10 shrink-0"
                      style={{color: 'var(--status-danger-text)'}}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
