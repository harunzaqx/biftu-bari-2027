import React, {useMemo, useState} from 'react';
import {AlertTriangle, ArrowRight, CheckCircle2, Download, GraduationCap, X} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import type {RolloverDecision} from '../types/school';
import {NumericInput} from './NumericInput';

export const RolloverWizardModal: React.FC<{onClose: () => void}> = ({onClose}) => {
  const {snapshot, settings, executeAcademicRollover} = useSchool();
  const closingYear = settings.academicYear;
  const defaultNextYear = String((parseInt(closingYear, 10) || 2019) + 1);

  const [nextYearEc, setNextYearEc] = useState(defaultNextYear);
  const [grade9SectionCount, setGrade9SectionCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [resultMsg, setResultMsg] = useState('');
  const [backupSaved, setBackupSaved] = useState(false);
  const [backupFilename, setBackupFilename] = useState('');

  // Compute default promotion decisions from closing-year marks & passMark
  const initialDecisions = useMemo(() => {
    const active = snapshot.students.filter(
      (s) => !s.deletedAt && s.registrationStatus === 'Active',
    );
    return active.map((st): RolloverDecision => {
      const s1Marks = snapshot.marks.filter(
        (m) => m.studentId === st.id && m.academicYear === closingYear && m.semester === 'S1',
      );
      const s2Marks = snapshot.marks.filter(
        (m) => m.studentId === st.id && m.academicYear === closingYear && m.semester === 'S2',
      );
      const s1Avg = s1Marks.length
        ? Number((s1Marks.reduce((a, b) => a + b.total, 0) / s1Marks.length).toFixed(1))
        : 0;
      const s2Avg = s2Marks.length
        ? Number((s2Marks.reduce((a, b) => a + b.total, 0) / s2Marks.length).toFixed(1))
        : s1Avg;
      const yearlyAverage = Number(((s1Avg + s2Avg) / 2).toFixed(1));
      const passes = yearlyAverage >= settings.passMark;

      if (st.grade === 12) {
        return {
          studentId: st.id,
          action: passes ? 'Graduate' : 'Repeat',
          yearlyAverage,
          s1Average: s1Avg,
          s2Average: s2Avg,
          rank: 0,
        };
      }
      return {
        studentId: st.id,
        action: passes ? 'Promote' : 'Repeat',
        targetStream: st.grade === 10 ? 'Natural Science' : undefined,
        yearlyAverage,
        s1Average: s1Avg,
        s2Average: s2Avg,
        rank: 0,
      };
    });
  }, [snapshot.students, snapshot.marks, closingYear, settings.passMark]);

  const [decisions, setDecisions] = useState<RolloverDecision[]>(initialDecisions);

  const updateDecision = (
    studentId: string,
    patch: Partial<RolloverDecision>,
  ) => {
    setDecisions((prev) =>
      prev.map((d) => (d.studentId === studentId ? {...d, ...patch} : d)),
    );
  };

  const counts = useMemo(() => {
    return {
      promote: decisions.filter((d) => d.action === 'Promote').length,
      repeat: decisions.filter((d) => d.action === 'Repeat').length,
      graduate: decisions.filter((d) => d.action === 'Graduate').length,
    };
  }, [decisions]);

  const handleDownloadSafetyBackup = () => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `BiftuBari_PreRollover_Backup_${closingYear}EC_${stamp}.json`;
    const archivePayload = {
      backupType: 'PRE_ROLLOVER_SAFETY_BACKUP',
      exportedAt: new Date().toISOString(),
      closingAcademicYearEc: closingYear,
      targetAcademicYearEc: nextYearEc,
      collections: {
        students: snapshot.students || [],
        teachers: snapshot.teachers || [],
        classFolders: snapshot.classFolders || [],
        subjects: snapshot.subjects || [],
        marks: snapshot.marks || [],
        attendance: snapshot.attendance || [],
        timetable: snapshot.timetable || [],
        examSchedules: snapshot.examSchedules || [],
        teacherAttendance: snapshot.teacherAttendance || [],
        calendarEvents: snapshot.calendarEvents || [],
        auditLogs: snapshot.auditLogs || [],
        directorLogs: snapshot.directorLogs || [],
        academicArchives: snapshot.academicArchives || [],
        schoolYearHistory: snapshot.schoolYearHistory || [],
        previousTranscripts: snapshot.previousTranscripts || [],
        credentials: snapshot.credentials || [],
      },
      ...snapshot,
      settings,
    };
    const blob = new Blob([JSON.stringify(archivePayload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setBackupFilename(filename);
    setBackupSaved(true);
  };

  const handleConfirm = async () => {
    if (!backupSaved) return;
    setBusy(true);
    setResultMsg('');
    try {
      const res = await executeAcademicRollover({
        nextYearEc,
        grade9SectionCount,
        decisions,
      });
      setResultMsg(res.message);
      if (res.ok) {
        window.setTimeout(onClose, 1200);
      }
    } finally {
      setBusy(false);
    }
  };

  const lettersPreview = 'ABCDEFGHIJ'
    .split('')
    .slice(0, grade9SectionCount)
    .join(', ');

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Start New Academic Year and Rollover"
    >
      <div className="bb-card w-full max-w-4xl rounded-2xl overflow-hidden my-auto flex flex-col max-h-[92dvh]">
        <div
          className="px-5 py-4 border-b flex items-center justify-between gap-3 shrink-0"
          style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <GraduationCap className="w-5 h-5 shrink-0" style={{color: 'var(--brand-primary)'}} />
            <div className="min-w-0">
              <h2 className="text-base font-bold truncate">
                Start New Academic Year (E.C.) & Rollover
              </h2>
              <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                Closing {closingYear} E.C. → Opening {nextYearEc} E.C. (Pass Mark: {settings.passMark})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close rollover wizard"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1">
                New Academic Year (E.C.)
              </label>
              <NumericInput
                inputMode="numeric"
                maxLength={4}
                min={2000}
                max={2099}
                defaultValue={Number(defaultNextYear)}
                fieldLabel="New Academic Year"
                value={nextYearEc}
                onRawChange={setNextYearEc}
                onCommitString={setNextYearEc}
                className="bb-input w-full tabular-data"
                placeholder="e.g., 2020"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">
                New Grade 9 Intake Section(s) ({lettersPreview})
              </label>
              <select
                value={grade9SectionCount}
                onChange={(e) => setGrade9SectionCount(Number(e.target.value))}
                className="bb-input w-full"
              >
                <option value={1}>1 Section (Section A)</option>
                <option value={2}>2 Sections (A, B)</option>
                <option value={3}>3 Sections (A, B, C)</option>
                <option value={4}>4 Sections (A, B, C, D)</option>
                <option value={5}>5 Sections (A, B, C, D, E)</option>
              </select>
            </div>
          </div>

          <div
            className="p-3.5 rounded-xl border text-xs flex items-start gap-2.5"
            style={{
              backgroundColor: 'var(--status-warning-bg)',
              borderColor: 'var(--status-warning-border)',
              color: 'var(--status-warning-text)',
            }}
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Snapshots <strong>{closingYear} E.C.</strong> into read-only Academic Archives (section teacher rosters, homerooms, monitors, and student summaries), keeps every permanent <strong>ENR-... / TCH-...</strong> ID and photo, clears active gradebooks/attendance for <strong>{nextYearEc} E.C.</strong>, and opens fresh Grade 9 intake sections ({lettersPreview}).
            </span>
          </div>

          <div
            className="p-4 rounded-xl border flex flex-wrap items-center justify-between gap-3"
            style={{
              backgroundColor: backupSaved ? 'var(--status-success-bg)' : 'var(--surface-elevated)',
              borderColor: backupSaved ? 'var(--status-success-border)' : 'var(--border-strong)',
            }}
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="text-xs font-bold flex items-center gap-1.5">
                {backupSaved ? (
                  <>
                    <CheckCircle2
                      className="w-4 h-4 shrink-0"
                      style={{color: 'var(--status-success-text)'}}
                    />
                    <span style={{color: 'var(--status-success-text)'}}>
                      Safety backup saved
                    </span>
                  </>
                ) : (
                  <span>Step 1 (Required): Download Pre-Rollover Safety Backup</span>
                )}
              </div>
              <p className="text-[11px] truncate" style={{color: 'var(--text-secondary)'}}>
                {backupSaved
                  ? backupFilename
                  : 'Exports all 14 local collections & current settings to a timestamped .json restore archive.'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadSafetyBackup}
              className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs shrink-0"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>
                {backupSaved
                  ? 'Download Backup Again (.json)'
                  : 'Download Pre-Rollover Safety Backup (.json)'}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap gap-4 text-xs font-semibold">
            <span style={{color: 'var(--status-success-text)'}}>Promote: {counts.promote}</span>
            <span style={{color: 'var(--status-warning-text)'}}>Repeating: {counts.repeat}</span>
            <span style={{color: 'var(--brand-primary)'}}>Graduate / Alumni: {counts.graduate}</span>
          </div>

          <div className="overflow-x-auto border rounded-xl" style={{borderColor: 'var(--border-subtle)'}}>
            <table className="w-full text-left text-xs min-w-[620px]">
              <thead>
                <tr
                  className="border-b"
                  style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)', color: 'var(--text-muted)'}}
                >
                  <th className="py-2.5 px-3 font-medium">Student</th>
                  <th className="py-2.5 px-3 font-medium">Current</th>
                  <th className="py-2.5 px-3 font-medium text-right">Yearly Avg</th>
                  <th className="py-2.5 px-3 font-medium">Decision</th>
                  <th className="py-2.5 px-3 font-medium">Grade 11 Stream</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
                {decisions.map((d) => {
                  const st = snapshot.students.find((s) => s.id === d.studentId);
                  if (!st) return null;
                  return (
                    <tr key={d.studentId}>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-sm">{st.fullName}</div>
                        <div className="tabular-data text-[11px]" style={{color: 'var(--text-muted)'}}>
                          {st.id}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        G{st.grade}{st.section} ({st.stream})
                      </td>
                      <td
                        className="py-2.5 px-3 text-right tabular-data font-bold"
                        style={{
                          color:
                            d.yearlyAverage >= settings.passMark
                              ? 'var(--status-success-text)'
                              : 'var(--status-danger-text)',
                        }}
                      >
                        {d.yearlyAverage.toFixed(1)}
                      </td>
                      <td className="py-2 px-3">
                        <select
                          value={d.action}
                          onChange={(e) =>
                            updateDecision(d.studentId, {
                              action: e.target.value as RolloverDecision['action'],
                            })
                          }
                          className="bb-input text-xs min-h-[38px] py-1"
                        >
                          {st.grade < 12 && <option value="Promote">Promote → G{st.grade + 1}</option>}
                          {st.grade === 12 && <option value="Graduate">Graduate / Alumni</option>}
                          <option value="Repeat">Repeating (Stay G{st.grade})</option>
                        </select>
                      </td>
                      <td className="py-2 px-3">
                        {st.grade === 10 && d.action === 'Promote' ? (
                          <select
                            value={d.targetStream || 'Natural Science'}
                            onChange={(e) =>
                              updateDecision(d.studentId, {
                                targetStream: e.target.value as 'Natural Science' | 'Social Science',
                              })
                            }
                            className="bb-input text-xs min-h-[38px] py-1"
                          >
                            <option value="Natural Science">Natural Science</option>
                            <option value="Social Science">Social Science</option>
                          </select>
                        ) : (
                          <span style={{color: 'var(--text-muted)'}}>—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {resultMsg && (
            <div
              className="p-3 rounded-xl border text-sm font-medium"
              style={{
                backgroundColor: 'var(--status-success-bg)',
                color: 'var(--status-success-text)',
                borderColor: 'var(--status-success-border)',
              }}
            >
              {resultMsg}
            </div>
          )}
        </div>

        <div
          className="px-5 py-4 border-t flex flex-wrap justify-end gap-2 shrink-0"
          style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}
        >
          <button type="button" onClick={onClose} className="bb-btn-secondary">
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || !backupSaved}
            onClick={handleConfirm}
            title={
              !backupSaved
                ? 'Download Pre-Rollover Safety Backup (.json) first to unlock rollover'
                : undefined
            }
            className="bb-btn-primary inline-flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span>{busy ? 'Rolling Over...' : 'Execute Academic Year Rollover'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
