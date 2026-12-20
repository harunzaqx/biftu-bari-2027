import React, {useMemo, useState} from 'react';
import {Save} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {subjectAppliesToFolder} from '../data/subjectPresets';
import type {AttendanceRecord, AttendanceStatus} from '../types/school';
import {todayISO} from '../utils/ethiopianDate';

export const AttendanceView: React.FC = () => {
  const {
    visibleFolders,
    visibleStudents,
    visibleSubjects,
    snapshot,
    session,
    settings,
    saveAttendanceBatch,
    showToast,
  } = useSchool();

  const [folderId, setFolderId] = useState(visibleFolders[0]?.id || 'G9A');
  const [date, setDate] = useState(todayISO());
  const [subjectId, setSubjectId] = useState<string>('homeroom');
  const [draft, setDraft] = useState<Record<string, AttendanceStatus>>({});

  const activeFolder = useMemo(
    () => visibleFolders.find((f) => f.id === folderId) || visibleFolders[0],
    [visibleFolders, folderId],
  );

  const folderSubjects = useMemo(() => {
    const active = visibleSubjects.filter((s) => s.status !== 'archived');
    if (!activeFolder) return active;
    return active.filter((s) =>
      subjectAppliesToFolder(s, activeFolder.grade, activeFolder.stream, activeFolder.id),
    );
  }, [visibleSubjects, activeFolder]);

  const effectiveSubjectId =
    subjectId === 'homeroom' || folderSubjects.some((s) => s.id === subjectId)
      ? subjectId
      : 'homeroom';

  const students = useMemo(
    () =>
      visibleStudents.filter(
        (s) => s.folderId === (activeFolder?.id || folderId) && s.registrationStatus === 'Active',
      ),
    [visibleStudents, activeFolder, folderId],
  );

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

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      <div className="bb-card rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div>
          <label className="block text-xs font-medium mb-1">Date</label>
          <input
            type="date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setDraft({});
            }}
            className="bb-input w-full"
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
          <select
            value={effectiveSubjectId}
            onChange={(e) => {
              setSubjectId(e.target.value);
              setDraft({});
            }}
            className="bb-input w-full"
          >
            <option value="homeroom">Homeroom Daily</option>
            {folderSubjects.map((sub) => (
              <option key={sub.id} value={sub.id}>
                Subject: {sub.name}
              </option>
            ))}
          </select>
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
            disabled={students.length === 0}
            className="bb-btn-primary flex-1 inline-flex items-center justify-center gap-1.5 text-xs"
          >
            <Save className="w-4 h-4" />
            <span>Save</span>
          </button>
        </div>
      </div>

      {students.length === 0 ? (
        <div className="bb-card rounded-2xl p-8 text-center text-sm" style={{color: 'var(--text-muted)'}}>
          No active students in this class folder.
        </div>
      ) : (
        <div className="bb-card rounded-2xl overflow-hidden">
          <div className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
            {students.map((s) => {
              const current = statusFor(s.id);
              return (
                <div
                  key={s.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-sm">{s.fullName}</div>
                    <div className="text-xs tabular-data" style={{color: 'var(--text-muted)'}}>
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
