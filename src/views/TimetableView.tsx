import React, {useMemo, useState} from 'react';
import {
  ArrowLeftRight,
  Clock,
  Plus,
  Printer,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {HierarchicalSubjectPicker} from '../components/HierarchicalSubjectPicker';
import {NumericInput, resolveBoundedNumber} from '../components/NumericInput';
import {
  getSubjectPeriodsForFolder,
  subjectAppliesToFolder,
} from '../data/subjectPresets';
import type {TimetableConfig, TimetableSlot} from '../types/school';
import type {TimetableSolveOutput} from '../utils/timetableSolver';
import {computePeriodClock} from '../utils/transcriptPdf';

const DAYS: Array<TimetableSlot['day']> = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

export const TimetableView: React.FC = () => {
  const {
    visibleFolders,
    snapshot,
    settings,
    isAdmin,
    isSubjectOnlyTeacher,
    hasTeacherAssignments,
    currentTeacher,
    getAllowedSubjectsForFolder,
    isHomeroomForFolder,
    saveTimetableConfig,
    saveTimetableSlot,
    deleteTimetableSlot,
    autoGenerateTimetableSection,
    autoGenerateWholeYearTimetable,
    performUndo,
    undoStack,
    showToast,
  } = useSchool();

  const cfg: TimetableConfig = settings.timetableConfig || {
    startTime: '08:00',
    periodDurationMinutes: 40,
    periodsPerDay: 6,
    breakAfterPeriod: 3,
    breakDurationMinutes: 15,
  };

  const cfgToDraft = (c: TimetableConfig) => ({
    startTime: c.startTime,
    periodDurationMinutes: String(c.periodDurationMinutes),
    periodsPerDay: String(c.periodsPerDay),
    breakAfterPeriod: String(c.breakAfterPeriod),
    breakDurationMinutes: String(c.breakDurationMinutes),
  });

  const [folderId, setFolderId] = useState(visibleFolders[0]?.id || '');
  const [mobileDay, setMobileDay] = useState<TimetableSlot['day']>('Mon');
  const [configOpen, setConfigOpen] = useState(false);
  const [draftCfg, setDraftCfg] = useState(() => cfgToDraft(cfg));
  const [swapSource, setSwapSource] = useState<{day: TimetableSlot['day']; period: number} | null>(null);
  const [editing, setEditing] = useState<{day: TimetableSlot['day']; period: number} | null>(null);
  const [generationSummary, setGenerationSummary] = useState<TimetableSolveOutput | null>(null);
  const [subjectId, setSubjectId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [substituteTeacherId, setSubstituteTeacherId] = useState('');

  const activeFolder = useMemo(
    () => visibleFolders.find((f) => f.id === folderId) || visibleFolders[0],
    [visibleFolders, folderId],
  );

  const periods = useMemo(
    () => Array.from({length: Math.max(4, Math.min(9, cfg.periodsPerDay))}, (_, i) => i + 1),
    [cfg.periodsPerDay],
  );

  const effectiveFolderId = activeFolder?.id || folderId;

  const folderSubjects = useMemo(() => {
    if (!activeFolder) return [];
    const baseSubjects = isAdmin
      ? snapshot.subjects.filter((s) => s.status !== 'archived')
      : getAllowedSubjectsForFolder(activeFolder.id).filter((s) => s.status !== 'archived');
    return baseSubjects.filter((s) =>
      subjectAppliesToFolder(s, activeFolder.grade, activeFolder.stream, activeFolder.id),
    );
  }, [isAdmin, snapshot.subjects, getAllowedSubjectsForFolder, activeFolder]);

  const slotMap = useMemo(() => {
    const map = new Map<string, TimetableSlot>();
    if (isSubjectOnlyTeacher) {
      snapshot.timetable
        .filter(
          (t) =>
            !t.deletedAt &&
            Boolean(
              currentTeacher &&
                (t.teacherId === currentTeacher.id ||
                  t.substituteTeacherId === currentTeacher.id),
            ),
        )
        .forEach((t) => map.set(`${t.day}_${t.period}`, t));
      return map;
    }
    const allowedSubIds = new Set(folderSubjects.map((s) => s.id));
    const isHomeroom = Boolean(activeFolder && isHomeroomForFolder(activeFolder.id));
    snapshot.timetable
      .filter((t) => {
        if (t.deletedAt) return false;
        if (t.folderId !== effectiveFolderId) return false;
        if (isAdmin || isHomeroom) return true;
        return (
          allowedSubIds.has(t.subjectId) ||
          Boolean(currentTeacher && t.teacherId === currentTeacher.id)
        );
      })
      .forEach((t) => map.set(`${t.day}_${t.period}`, t));
    return map;
  }, [
    snapshot.timetable,
    effectiveFolderId,
    folderSubjects,
    activeFolder,
    isHomeroomForFolder,
    isAdmin,
    isSubjectOnlyTeacher,
    currentTeacher,
  ]);

  // Remaining-quota subject palette
  const subjectQuotas = useMemo(() => {
    const used = new Map<string, number>();
    slotMap.forEach((slot) => used.set(slot.subjectId, (used.get(slot.subjectId) || 0) + 1));
    return folderSubjects.map((sub) => {
      const assigned = used.get(sub.id) || 0;
      const target = getSubjectPeriodsForFolder(sub, activeFolder);
      return {subject: sub, assigned, target, remaining: Math.max(0, target - assigned)};
    });
  }, [folderSubjects, activeFolder, slotMap]);

  const conflictFreeTeachers = useMemo(() => {
    if (!editing) return snapshot.teachers.filter((t) => !t.deletedAt).map((t) => ({...t, isBusy: false, clashText: undefined as string | undefined}));
    const busy = new Map<string, string>(); // teacherId -> folderId
    snapshot.timetable.forEach((t) => {
      if (!t.deletedAt && t.day === editing.day && t.period === editing.period && t.folderId !== folderId && t.teacherId) {
        busy.set(t.teacherId, t.folderId);
      }
    });
    return snapshot.teachers
      .filter((t) => !t.deletedAt)
      .map((t) => {
        const clashFolderId = busy.get(t.id);
        const clashFolder = clashFolderId ? snapshot.classFolders.find((f) => f.id === clashFolderId) : null;
        const clashText = clashFolder ? clashFolder.label : clashFolderId;
        return {
          ...t,
          isBusy: Boolean(clashFolderId),
          clashText,
        };
      });
  }, [snapshot.teachers, snapshot.timetable, editing, folderId, snapshot.classFolders]);

  const openEditor = (day: TimetableSlot['day'], period: number) => {
    if (!isAdmin) return;
    if (swapSource) {
      handleSwap(swapSource, {day, period});
      return;
    }
    const existing = slotMap.get(`${day}_${period}`);
    setSubjectId(existing?.subjectId || folderSubjects[0]?.id || 'MATH');
    setTeacherId(existing?.teacherId || '');
    setSubstituteTeacherId(existing?.substituteTeacherId || '');
    setEditing({day, period});
  };

  const handleSwap = (
    from: {day: TimetableSlot['day']; period: number},
    to: {day: TimetableSlot['day']; period: number},
  ) => {
    setSwapSource(null);
    if (from.day === to.day && from.period === to.period) return;
    const slotA = slotMap.get(`${from.day}_${from.period}`);
    const slotB = slotMap.get(`${to.day}_${to.period}`);
    if (!slotA && !slotB) return;

    const now = new Date().toISOString();
    // Conflict check for teacher swap
    if (slotA?.teacherId) {
      const clash = snapshot.timetable.find(
        (t) =>
          t.day === to.day &&
          t.period === to.period &&
          t.teacherId === slotA.teacherId &&
          t.folderId !== folderId,
      );
      if (clash) {
        showToast(`Teacher clash: already assigned to ${clash.folderId} (${to.day} P${to.period})`);
        return;
      }
    }
    if (slotB?.teacherId) {
      const clash = snapshot.timetable.find(
        (t) =>
          t.day === from.day &&
          t.period === from.period &&
          t.teacherId === slotB.teacherId &&
          t.folderId !== folderId,
      );
      if (clash) {
        showToast(`Teacher clash: already assigned to ${clash.folderId} (${from.day} P${from.period})`);
        return;
      }
    }

    if (slotA) {
      saveTimetableSlot({
        ...slotA,
        id: `${folderId}_${to.day}_${to.period}`,
        day: to.day,
        period: to.period,
        updatedAt: now,
      });
    } else {
      deleteTimetableSlot(`${folderId}_${to.day}_${to.period}`);
    }

    if (slotB) {
      saveTimetableSlot({
        ...slotB,
        id: `${folderId}_${from.day}_${from.period}`,
        day: from.day,
        period: from.period,
        updatedAt: now,
      });
    } else {
      deleteTimetableSlot(`${folderId}_${from.day}_${from.period}`);
    }
    showToast(`Swapped ${from.day} P${from.period} ↔ ${to.day} P${to.period}`);
  };

  const handleSaveSlot = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    if (teacherId) {
      const clash = snapshot.timetable.find(
        (t) =>
          t.day === editing.day &&
          t.period === editing.period &&
          t.teacherId === teacherId &&
          t.folderId !== folderId,
      );
      if (clash) {
        showToast(`Teacher clash detected in ${clash.folderId} (${editing.day} P${editing.period})`);
        return;
      }
    }
    saveTimetableSlot({
      id: `${folderId}_${editing.day}_${editing.period}`,
      folderId,
      day: editing.day,
      period: editing.period,
      subjectId,
      teacherId,
      substituteTeacherId: substituteTeacherId || undefined,
      updatedAt: new Date().toISOString(),
      deviceId: settings.deviceId,
    });
    setEditing(null);
  };

  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    saveTimetableConfig({
      startTime: draftCfg.startTime || '08:00',
      periodDurationMinutes: resolveBoundedNumber(draftCfg.periodDurationMinutes, {min: 25, max: 90, defaultValue: 40}).value,
      periodsPerDay: resolveBoundedNumber(draftCfg.periodsPerDay, {min: 4, max: 9, defaultValue: 6}).value,
      breakAfterPeriod: resolveBoundedNumber(draftCfg.breakAfterPeriod, {min: 1, max: 8, defaultValue: 3}).value,
      breakDurationMinutes: resolveBoundedNumber(draftCfg.breakDurationMinutes, {min: 5, max: 60, defaultValue: 15}).value,
    });
    setConfigOpen(false);
  };

  const getSubjectName = (id: string) =>
    snapshot.subjects.find((s) => s.id === id)?.name || id;
  const getTeacherName = (id: string) =>
    snapshot.teachers.find((t) => t.id === id)?.fullName || 'Unassigned';
  const getFolderLabel = (id: string) =>
    snapshot.classFolders.find((f) => f.id === id)?.label || id;

  const renderSlotCard = (day: TimetableSlot['day'], period: number) => {
    const slot = slotMap.get(`${day}_${period}`);
    const isSwapPicked = swapSource?.day === day && swapSource?.period === period;

    return (
      <button
        key={`${day}_${period}`}
        type="button"
        draggable={isAdmin && Boolean(slot)}
        onDragStart={(e) => {
          e.dataTransfer.setData('application/json', JSON.stringify({day, period}));
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!isAdmin) return;
          try {
            const from = JSON.parse(e.dataTransfer.getData('application/json')) as {
              day: TimetableSlot['day'];
              period: number;
            };
            if (from?.day && from?.period) handleSwap(from, {day, period});
          } catch {
            // ignore bad drop payload
          }
        }}
        onClick={() => openEditor(day, period)}
        disabled={!isAdmin && !slot}
        className="w-full min-h-[72px] p-2.5 rounded-xl border text-left transition-colors hover:bg-[var(--brand-soft)]"
        style={{
          backgroundColor: isSwapPicked
            ? 'var(--brand-soft)'
            : slot
              ? 'var(--surface-elevated)'
              : 'transparent',
          borderColor: isSwapPicked
            ? 'var(--brand-primary)'
            : slot
              ? 'var(--border-strong)'
              : 'var(--border-subtle)',
          borderWidth: isSwapPicked ? '2px' : '1px',
        }}
      >
        {slot ? (
          <>
            <div className="font-semibold text-xs truncate" style={{color: 'var(--brand-primary)'}}>
              {getSubjectName(slot.subjectId)}
            </div>
            <div className="text-[11px] truncate mt-0.5" style={{color: 'var(--text-secondary)'}}>
              {isSubjectOnlyTeacher ? (
                <span>
                  {getFolderLabel(slot.folderId)}
                  {currentTeacher && slot.substituteTeacherId === currentTeacher.id
                    ? ' (Substitute)'
                    : ''}
                </span>
              ) : (
                <>
                  {getTeacherName(slot.teacherId)}
                  {slot.substituteTeacherId && (
                    <span style={{color: 'var(--status-warning-text)'}}>
                      {' '}(Sub: {getTeacherName(slot.substituteTeacherId)})
                    </span>
                  )}
                </>
              )}
            </div>
          </>
        ) : isAdmin ? (
          <div className="flex items-center gap-1 text-xs" style={{color: 'var(--text-muted)'}}>
            <Plus className="w-3.5 h-3.5" />
            <span>{swapSource ? 'Move here' : 'Assign'}</span>
          </div>
        ) : (
          <span className="text-xs" style={{color: 'var(--text-muted)'}}>—</span>
        )}
      </button>
    );
  };

  if (!isAdmin && (!hasTeacherAssignments || visibleFolders.length === 0)) {
    return (
      <div className="max-w-3xl mx-auto">
        <div
          className="bb-card rounded-2xl p-8 text-center space-y-2"
          style={{color: 'var(--text-secondary)'}}
        >
          <h2 className="text-base font-bold" style={{color: 'var(--text-primary)'}}>
            No Classes Assigned
          </h2>
          <p className="text-sm">
            No classes or subjects are assigned to your account yet. Contact the school administrator.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-7xl mx-auto">
      {/* Toolbar */}
      <div className="no-print bb-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="font-bold text-base">
              {isSubjectOnlyTeacher
                ? 'My Timetable (Read-Only)'
                : `Weekly Timetable · ${activeFolder?.label || folderId}`}
            </h2>
            <p className="text-xs tabular-data" style={{color: 'var(--text-muted)'}}>
              Starts {cfg.startTime} · {cfg.periodDurationMinutes} min periods · Locked {cfg.breakDurationMinutes} min break after P{cfg.breakAfterPeriod}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {!isSubjectOnlyTeacher && (
              <select
                value={effectiveFolderId}
                onChange={(e) => {
                  setFolderId(e.target.value);
                  setSwapSource(null);
                }}
                className="bb-input sm:w-52"
              >
                {visibleFolders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => window.print()}
              className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
            >
              <Printer className="w-4 h-4" />
              <span>Print</span>
            </button>

            {isAdmin && undoStack.length > 0 && (
              <button
                type="button"
                onClick={performUndo}
                className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
              >
                <Undo2 className="w-4 h-4" />
                <span>Undo</span>
              </button>
            )}
          </div>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap gap-2 pt-2 border-t" style={{borderColor: 'var(--border-subtle)'}}>
            <button
              type="button"
              onClick={() => {
                const res = autoGenerateWholeYearTimetable();
                setGenerationSummary(res);
              }}
              className="bb-btn-primary min-h-[44px] inline-flex items-center gap-1.5 text-xs"
            >
              <Sparkles className="w-4 h-4" />
              <span>Generate All Classes (Full Year)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const res = autoGenerateTimetableSection(folderId);
                setGenerationSummary(res);
              }}
              className="bb-btn-secondary min-h-[44px] inline-flex items-center gap-1.5 text-xs"
            >
              <Sparkles className="w-4 h-4" />
              <span>Auto-Generate Section</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setDraftCfg(cfgToDraft(cfg));
                setConfigOpen(true);
              }}
              className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
            >
              <Clock className="w-4 h-4" />
              <span>Clock & Break</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setSwapSource(swapSource ? null : {day: 'Mon', period: 1})
              }
              className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
              style={
                swapSource
                  ? {backgroundColor: 'var(--brand-soft)', color: 'var(--brand-primary)'}
                  : undefined
              }
            >
              <ArrowLeftRight className="w-4 h-4" />
              <span>{swapSource ? 'Cancel Swap' : 'Tap-to-Swap Mode'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Remaining-Quota Subject Palette */}
      {!isSubjectOnlyTeacher && (
        <section className="no-print bb-card rounded-2xl p-4 space-y-2">
          <h3 className="text-xs font-bold" style={{color: 'var(--text-muted)'}}>
            Subject Weekly Quotas (Remaining / Target)
          </h3>
          <div className="flex flex-wrap gap-2">
            {subjectQuotas.map((q) => (
              <span
                key={q.subject.id}
                className="px-2.5 py-1 rounded-lg border text-xs tabular-data font-medium"
                style={{
                  backgroundColor:
                    q.remaining === 0 ? 'var(--status-success-bg)' : 'var(--surface-elevated)',
                  borderColor:
                    q.remaining === 0 ? 'var(--status-success-border)' : 'var(--border-subtle)',
                  color:
                    q.remaining === 0 ? 'var(--status-success-text)' : 'var(--text-primary)',
                }}
              >
                {q.subject.code}: {q.remaining}/{q.target}
              </span>
            ))}
          </div>
        </section>
      )}

      {/* Print Header */}
      <div className="hidden print:block text-center mb-4">
        <h1 className="text-lg font-bold">{settings.schoolName}</h1>
        <p className="text-xs">
          {isSubjectOnlyTeacher
            ? `My Timetable — ${currentTeacher?.fullName || 'Teacher'} · Academic Year ${settings.academicYear} E.C.`
            : `Weekly Timetable — ${activeFolder?.label} · Academic Year ${settings.academicYear} E.C.`}
        </p>
      </div>

      {/* Phone Tabbed Day View (< 768px) */}
      <div className="md:hidden space-y-3">
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {DAYS.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setMobileDay(d)}
              className="min-h-[44px] px-4 rounded-xl text-xs font-bold shrink-0 border"
              style={
                mobileDay === d
                  ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF', borderColor: 'transparent'}
                  : {backgroundColor: 'var(--surface-card)', borderColor: 'var(--border-subtle)'}
              }
            >
              {d}
            </button>
          ))}
        </div>
        <div className="space-y-2.5">
          {periods.map((period) => {
            const clock = computePeriodClock(
              cfg.startTime,
              cfg.periodDurationMinutes,
              period,
              cfg.breakAfterPeriod,
              cfg.breakDurationMinutes,
            );
            return (
              <React.Fragment key={period}>
                <div className="bb-card rounded-2xl p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-bold tabular-data">
                    <span style={{color: 'var(--brand-primary)'}}>Period {period}</span>
                    <span style={{color: 'var(--text-muted)'}}>
                      {clock.start} – {clock.end}
                    </span>
                  </div>
                  {renderSlotCard(mobileDay, period)}
                </div>
                {clock.breakRange && (
                  <div
                    className="px-4 py-2 rounded-xl border text-center text-xs font-semibold tabular-data"
                    style={{
                      backgroundColor: 'var(--brand-soft)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--brand-primary)',
                    }}
                  >
                    Break · {clock.breakRange.start} – {clock.breakRange.end} ({cfg.breakDurationMinutes} min · Locked)
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Tablet & Desktop Mon–Fri Matrix (>= 768px) */}
      <div className="hidden md:block bb-card rounded-2xl overflow-x-auto">
        <table className="w-full text-sm min-w-[780px]">
          <thead>
            <tr
              className="border-b text-xs"
              style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}
            >
              <th className="py-3 px-3 text-left font-medium w-32">Period / Clock</th>
              {DAYS.map((day) => (
                <th key={day} className="py-3 px-3 text-left font-medium">
                  {day}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
            {periods.map((period) => {
              const clock = computePeriodClock(
                cfg.startTime,
                cfg.periodDurationMinutes,
                period,
                cfg.breakAfterPeriod,
                cfg.breakDurationMinutes,
              );
              return (
                <React.Fragment key={period}>
                  <tr>
                    <td className="py-3 px-3 align-middle">
                      <div className="font-bold tabular-data" style={{color: 'var(--brand-primary)'}}>
                        P{period}
                      </div>
                      <div className="text-[11px] tabular-data" style={{color: 'var(--text-muted)'}}>
                        {clock.start}–{clock.end}
                      </div>
                    </td>
                    {DAYS.map((day) => (
                      <td key={day} className="p-2 align-top">
                        {renderSlotCard(day, period)}
                      </td>
                    ))}
                  </tr>
                  {clock.breakRange && (
                    <tr style={{backgroundColor: 'var(--brand-soft)'}}>
                      <td
                        colSpan={6}
                        className="py-2 px-4 text-center text-xs font-semibold tabular-data"
                        style={{color: 'var(--brand-primary)'}}
                      >
                        Short Break · {clock.breakRange.start} – {clock.breakRange.end} ({cfg.breakDurationMinutes} min · Locked)
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Slot Editor Modal */}
      {editing && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form onSubmit={handleSaveSlot} className="bb-card w-full max-w-md rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold">
                Assign {editing.day} · Period {editing.period}
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Subject</label>
              <HierarchicalSubjectPicker
                value={subjectId}
                onChange={setSubjectId}
                activeFolder={activeFolder}
                availableSubjects={folderSubjects}
                resetKey={`${effectiveFolderId}_${editing.day}_${editing.period}`}
                ariaLabel="Subject"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Primary Teacher</label>
              <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} className="bb-input w-full">
                <option value="">Select Teacher</option>
                {conflictFreeTeachers.map((t) => (
                  <option key={t.id} value={t.id} disabled={t.isBusy}>
                    {t.fullName} {t.isBusy ? `(Already teaching ${t.clashText})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Substitute Teacher (Optional)</label>
              <select
                value={substituteTeacherId}
                onChange={(e) => setSubstituteTeacherId(e.target.value)}
                className="bb-input w-full"
              >
                <option value="">None</option>
                {snapshot.teachers
                  .filter((t) => !t.deletedAt && t.id !== teacherId)
                  .map((t) => (
                    <option key={t.id} value={t.id}>{t.fullName}</option>
                  ))}
              </select>
            </div>
            <div className="flex items-center justify-between gap-2 pt-2">
              {slotMap.get(`${editing.day}_${editing.period}`) ? (
                <button
                  type="button"
                  onClick={() => {
                    deleteTimetableSlot(`${folderId}_${editing.day}_${editing.period}`);
                    setEditing(null);
                  }}
                  className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                  style={{color: 'var(--status-danger-text)'}}
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Clear</span>
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <button type="button" onClick={() => setEditing(null)} className="bb-btn-secondary">Cancel</button>
                <button type="submit" className="bb-btn-primary">Save Slot</button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Clock & Break Config Modal */}
      {configOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form onSubmit={handleSaveConfig} className="bb-card w-full max-w-md rounded-2xl p-6 space-y-4">
            <h3 className="font-bold">Timetable Clock & Break Settings</h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span>First Period Start</span>
                <input
                  type="time"
                  value={draftCfg.startTime}
                  onChange={(e) => setDraftCfg({...draftCfg, startTime: e.target.value})}
                  className="bb-input w-full"
                />
              </label>
              <label className="space-y-1">
                <span>Period Length (min)</span>
                <NumericInput
                  inputMode="numeric"
                  min={25}
                  max={90}
                  defaultValue={40}
                  fieldLabel="Period Length"
                  value={draftCfg.periodDurationMinutes}
                  onRawChange={(raw) => setDraftCfg((prev) => ({...prev, periodDurationMinutes: raw}))}
                  onCommitNumber={(val) => setDraftCfg((prev) => ({...prev, periodDurationMinutes: String(val)}))}
                  className="bb-input w-full tabular-data"
                />
              </label>
              <label className="space-y-1">
                <span>Periods per Day</span>
                <NumericInput
                  inputMode="numeric"
                  min={4}
                  max={9}
                  defaultValue={6}
                  fieldLabel="Periods per Day"
                  value={draftCfg.periodsPerDay}
                  onRawChange={(raw) => setDraftCfg((prev) => ({...prev, periodsPerDay: raw}))}
                  onCommitNumber={(val) => setDraftCfg((prev) => ({...prev, periodsPerDay: String(val)}))}
                  className="bb-input w-full tabular-data"
                />
              </label>
              <label className="space-y-1">
                <span>Break After Period</span>
                <NumericInput
                  inputMode="numeric"
                  min={1}
                  max={8}
                  defaultValue={3}
                  fieldLabel="Break After Period"
                  value={draftCfg.breakAfterPeriod}
                  onRawChange={(raw) => setDraftCfg((prev) => ({...prev, breakAfterPeriod: raw}))}
                  onCommitNumber={(val) => setDraftCfg((prev) => ({...prev, breakAfterPeriod: String(val)}))}
                  className="bb-input w-full tabular-data"
                />
              </label>
              <label className="col-span-2 space-y-1">
                <span>Break Duration (min)</span>
                <NumericInput
                  inputMode="numeric"
                  min={5}
                  max={60}
                  defaultValue={15}
                  fieldLabel="Break Duration"
                  value={draftCfg.breakDurationMinutes}
                  onRawChange={(raw) => setDraftCfg((prev) => ({...prev, breakDurationMinutes: raw}))}
                  onCommitNumber={(val) => setDraftCfg((prev) => ({...prev, breakDurationMinutes: String(val)}))}
                  className="bb-input w-full tabular-data"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfigOpen(false)} className="bb-btn-secondary">Cancel</button>
              <button type="submit" className="bb-btn-primary">Apply Clock</button>
            </div>
          </form>
        </div>
      )}

      {/* Full-Year Timetable Generation Summary Modal */}
      {generationSummary && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Timetable Generation Summary"
        >
          <div className="bb-card w-full max-w-lg rounded-2xl p-6 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">Full-Year Timetable Summary</h3>
              <button
                type="button"
                onClick={() => setGenerationSummary(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]"
                aria-label="Close summary"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border p-3" style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}>
                <div style={{color: 'var(--text-muted)'}}>Sections Scheduled</div>
                <div className="text-lg font-extrabold tabular-data mt-0.5" style={{color: 'var(--brand-primary)'}}>
                  {generationSummary.sectionsScheduled}
                </div>
              </div>
              <div className="rounded-xl border p-3" style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}>
                <div style={{color: 'var(--text-muted)'}}>Total Periods Placed</div>
                <div className="text-lg font-extrabold tabular-data mt-0.5" style={{color: 'var(--status-success-text)'}}>
                  {generationSummary.totalPeriodsPlaced}
                </div>
              </div>
            </div>

            {generationSummary.holidayNotes.length > 0 && (
              <div className="rounded-xl border p-3 text-xs space-y-1" style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--brand-soft)'}}>
                <div className="font-bold" style={{color: 'var(--brand-primary)'}}>
                  Academic Calendar Holidays Respected ({generationSummary.holidayNotes.length})
                </div>
                <p style={{color: 'var(--text-secondary)'}}>
                  {generationSummary.holidayNotes.join(' · ')}
                </p>
              </div>
            )}

            {generationSummary.unplacedSlots.length === 0 ? (
              <div
                className="rounded-xl border p-3.5 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--status-success-bg)',
                  borderColor: 'var(--status-success-border)',
                  color: 'var(--status-success-text)',
                }}
              >
                Zero teacher conflicts across all sections — 100% of weekly quotas placed cleanly.
              </div>
            ) : (
              <div className="space-y-2">
                <div className="text-xs font-bold" style={{color: 'var(--status-warning-text)'}}>
                  Unplaced Quotas ({generationSummary.unplacedSlots.length})
                </div>
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {generationSummary.unplacedSlots.map((u, idx) => (
                    <div
                      key={`${u.folderId}_${u.subjectId}_${idx}`}
                      className="rounded-xl border p-3 text-xs space-y-0.5"
                      style={{
                        backgroundColor: 'var(--status-warning-bg)',
                        borderColor: 'var(--status-warning-border)',
                        color: 'var(--status-warning-text)',
                      }}
                    >
                      <div className="font-bold">
                        {u.folderLabel} · {u.subjectName} ({u.periodsRemaining} period(s) remaining)
                      </div>
                      <div>{u.reason}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setGenerationSummary(null)}
                className="bb-btn-primary min-h-[44px]"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default TimetableView;
