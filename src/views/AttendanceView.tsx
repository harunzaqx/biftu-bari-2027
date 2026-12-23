import React, {useMemo, useState} from 'react';
import {CalendarCheck2, Download, FileSpreadsheet, Save} from 'lucide-react';
import {EthiopianDateInput} from '../components/EthiopianDateInput';
import {HierarchicalSubjectPicker} from '../components/HierarchicalSubjectPicker';
import {useSchool} from '../context/SchoolContext';
import {subjectAppliesToFolder} from '../data/subjectPresets';
import type {AttendanceRecord, AttendanceStatus} from '../types/school';
import {
  buildMonthlyAttendanceRegister,
  buildMonthlyAttendanceRegisterPdfBlob,
  exportMonthlyAttendanceRegisterXlsx,
} from '../utils/attendanceRegisterPdf';
import {
  compareStudentsByRollThenName,
  getEthiopianHolidayForIso,
  todayISO,
} from '../utils/ethiopianDate';
import {savePdfCrossPlatform} from '../utils/idCardPdf';

export const AttendanceView: React.FC = () => {
  const {
    isAdmin,
    hasTeacherAssignments,
    visibleFolders,
    visibleStudents,
    getAllowedSubjectsForFolder,
    isHomeroomForFolder,
    snapshot,
    session,
    settings,
    saveAttendanceBatch,
    showToast,
  } = useSchool();

  const [folderId, setFolderId] = useState(visibleFolders[0]?.id || '');
  const [date, setDate] = useState(todayISO());
  const [registerMonth, setRegisterMonth] = useState(() => todayISO().slice(0, 7));
  const [subjectId, setSubjectId] = useState<string>('homeroom');
  const [draft, setDraft] = useState<Record<string, AttendanceStatus>>({});

  const activeFolder = useMemo(
    () => visibleFolders.find((f) => f.id === folderId) || visibleFolders[0],
    [visibleFolders, folderId],
  );

  const folderSubjects = useMemo(() => {
    if (!activeFolder) return [];
    const allowed = getAllowedSubjectsForFolder(activeFolder.id).filter(
      (s) => s.status !== 'archived',
    );
    return allowed.filter((s) =>
      subjectAppliesToFolder(s, activeFolder.grade, activeFolder.stream, activeFolder.id),
    );
  }, [getAllowedSubjectsForFolder, activeFolder]);

  const canTakeHomeroom = isAdmin || (activeFolder ? isHomeroomForFolder(activeFolder.id) : false);

  const effectiveSubjectId =
    subjectId === 'homeroom' && canTakeHomeroom
      ? 'homeroom'
      : folderSubjects.some((s) => s.id === subjectId)
        ? subjectId
        : canTakeHomeroom
          ? 'homeroom'
          : folderSubjects[0]?.id || '';

  const students = useMemo(
    () =>
      visibleStudents
        .filter(
          (s) =>
            s.folderId === (activeFolder?.id || folderId) &&
            s.registrationStatus === 'Active',
        )
        .sort(compareStudentsByRollThenName),
    [visibleStudents, activeFolder, folderId],
  );

  const selectedHoliday = useMemo(
    () => getEthiopianHolidayForIso(date, snapshot.calendarEvents),
    [date, snapshot.calendarEvents],
  );

  const canExportMonthlyRegister =
    isAdmin || (activeFolder ? isHomeroomForFolder(activeFolder.id) : false);

  const handleExportRegisterPdf = async () => {
    const targetFolderId = activeFolder?.id || folderId;
    if (!targetFolderId || !canExportMonthlyRegister) return;
    const reg = buildMonthlyAttendanceRegister(snapshot, targetFolderId, registerMonth);
    const {blob, filename} = buildMonthlyAttendanceRegisterPdfBlob(reg, snapshot);
    await savePdfCrossPlatform(blob, filename);
    showToast(`Saved ${filename}`);
  };

  const handleExportRegisterXlsx = () => {
    const targetFolderId = activeFolder?.id || folderId;
    if (!targetFolderId || !canExportMonthlyRegister) return;
    const reg = buildMonthlyAttendanceRegister(snapshot, targetFolderId, registerMonth);
    const filename = exportMonthlyAttendanceRegisterXlsx(reg);
    showToast(`Exported ${filename}`);
  };

  const existingMap = useMemo(() => {
    const map = new Map<string, AttendanceStatus>();
    snapshot.attendance
      .filter(
        (a) =>
          a.date === date &&
          a.folderId === (activeFolder?.id || folderId) &&
          a.subjectId === effectiveSubjectId,
      )
      .forEach((a) => map.set(a.studentId, a.status));
    return map;
  }, [snapshot.attendance, date, activeFolder, folderId, effectiveSubjectId]);

  const statusFor = (studentId: string): AttendanceStatus =>
    draft[studentId] || existingMap.get(studentId) || 'Present';

  const markAllPresent = () => {
    const next: Record<string, AttendanceStatus> = {};
    students.forEach((s) => {
      next[s.id] = 'Present';
    });
    setDraft(next);
  };

  const handleSave = () => {
    const now = new Date().toISOString();
    const targetFolderId = activeFolder?.id || folderId;
    const batch: AttendanceRecord[] = students.map((s) => ({
      id: `${date}_${targetFolderId}_${effectiveSubjectId}_${s.id}`,
      date,
      folderId: targetFolderId,
      subjectId: effectiveSubjectId,
      studentId: s.id,
      status: statusFor(s.id),
      recordedBy: session.username || 'Admin',
      updatedAt: now,
      deviceId: settings.deviceId,
    }));
    saveAttendanceBatch(batch);
    setDraft({});
    showToast(`Saved attendance for ${batch.length} student(s)`);
  };

  const statuses: AttendanceStatus[] = ['Present', 'Absent', 'Late', 'Excused'];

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
    <div className="space-y-5 max-w-6xl mx-auto">
      <div className="bb-card rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div>
          <EthiopianDateInput
            label="Date (E.C.)"
            value={date}
            calendarEvents={snapshot.calendarEvents}
            onChange={(nextIso) => {
              if (nextIso) {
                setDate(nextIso);
                setDraft({});
              }
            }}
          />
        </div>
        <div>
          <label className="block text-xs font-medium mb-1">Class Section</label>
          <select
            value={activeFolder?.id || folderId}
            onChange={(e) => {
              setFolderId(e.target.value);
              setSubjectId('homeroom');
              setDraft({});
            }}
            className="bb-input w-full"
          >
            {visibleFolders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium mb-1">Roll-Call Mode</label>
          <HierarchicalSubjectPicker
            value={effectiveSubjectId}
            onChange={(nextId) => {
              setSubjectId(nextId);
              setDraft({});
            }}
            activeFolder={activeFolder}
            availableSubjects={folderSubjects}
            resetKey={activeFolder?.id || folderId}
            includeHomeroomOption={canTakeHomeroom}
            homeroomLabel="Homeroom Daily"
            ariaLabel="Roll-Call Mode"
          />
        </div>
        <div className="flex items-end gap-2">
          <button
            type="button"
            onClick={markAllPresent}
            className="bb-btn-secondary flex-1 text-xs"
          >
            All Present
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={students.length === 0 || !effectiveSubjectId}
            className="bb-btn-primary flex-1 inline-flex items-center justify-center gap-1.5 text-xs"
          >
            <Save className="w-4 h-4" />
            <span>Save</span>
          </button>
        </div>
      </div>

      {selectedHoliday && (
        <div
          className="px-4 py-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs font-semibold"
          style={{
            backgroundColor: 'var(--status-warning-bg)',
            borderColor: 'var(--status-warning-border)',
            color: 'var(--status-warning-text)',
          }}
        >
          <div className="flex items-center gap-2">
            <CalendarCheck2 className="w-4 h-4 shrink-0" />
            <span>
              Holiday / Non-School Day: <strong>{selectedHoliday.title}</strong>
              {selectedHoliday.ecLabel ? ` (${selectedHoliday.ecLabel})` : ''}
            </span>
          </div>
          <span className="px-2 py-0.5 rounded bg-white/60 border border-amber-300 text-[11px] font-bold">
            Holiday Column Marked (H)
          </span>
        </div>
      )}

      {canExportMonthlyRegister && activeFolder && (
        <div className="bb-card rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs">
            <div className="font-bold">Monthly Class Attendance Register</div>
            <div style={{color: 'var(--text-muted)'}}>
              Export dual E.C./G.C. monthly sheet for {activeFolder.label}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="month"
              value={registerMonth}
              onChange={(e) => setRegisterMonth(e.target.value || todayISO().slice(0, 7))}
              aria-label="Register Month"
              className="bb-input text-xs tabular-data"
            />
            <button
              type="button"
              onClick={() => void handleExportRegisterPdf()}
              disabled={students.length === 0}
              className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
            >
              <Download className="w-4 h-4" />
              <span>Monthly PDF</span>
            </button>
            <button
              type="button"
              onClick={handleExportRegisterXlsx}
              disabled={students.length === 0}
              className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Monthly XLSX</span>
            </button>
          </div>
        </div>
      )}

      {students.length === 0 ? (
        <div className="bb-card rounded-2xl p-8 text-center text-sm" style={{color: 'var(--text-muted)'}}>
          No active students in this class folder.
        </div>
      ) : (
        <div className="bb-card rounded-2xl overflow-hidden">
          <div className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
            {students.map((s, idx) => {
              const current = statusFor(s.id);
              const rollDisplay = s.rollNumber ?? idx + 1;
              return (
                <div
                  key={s.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-sm flex items-center gap-2">
                      <span
                        className="px-1.5 py-0.5 rounded bg-[var(--brand-soft)] text-[11px] font-bold tabular-data shrink-0"
                        style={{color: 'var(--brand-primary)'}}
                      >
                        #{rollDisplay}
                      </span>
                      <span className="truncate">{s.fullName}</span>
                    </div>
                    <div className="text-xs tabular-data mt-0.5" style={{color: 'var(--text-muted)'}}>
                      {s.id} · {s.gender}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {statuses.map((st) => {
                      const active = current === st;
                      const bg =
                        st === 'Present'
                          ? 'var(--status-success-bg)'
                          : st === 'Absent'
                            ? 'var(--status-danger-bg)'
                            : st === 'Late'
                              ? 'var(--status-warning-bg)'
                              : 'var(--brand-soft)';
                      const color =
                        st === 'Present'
                          ? 'var(--status-success-text)'
                          : st === 'Absent'
                            ? 'var(--status-danger-text)'
                            : st === 'Late'
                              ? 'var(--status-warning-text)'
                              : 'var(--brand-primary)';
                      return (
                        <button
                          key={st}
                          type="button"
                          onClick={() =>
                            setDraft((prev) => ({...prev, [s.id]: st}))
                          }
                          className="min-h-[44px] px-3 rounded-xl text-xs font-semibold border transition-colors"
                          style={
                            active
                              ? {backgroundColor: bg, color, borderColor: color}
                              : {
                                  backgroundColor: 'var(--surface-elevated)',
                                  color: 'var(--text-secondary)',
                                  borderColor: 'var(--border-subtle)',
                                }
                          }
                        >
                          {st}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
