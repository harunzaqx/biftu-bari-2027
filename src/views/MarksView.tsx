import React, {useMemo, useRef, useState} from 'react';
import {CheckCircle2, Download, Lock, Save, Unlock, Upload, UserX} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {EthiopianDateInput} from '../components/EthiopianDateInput';
import {HierarchicalSubjectPicker} from '../components/HierarchicalSubjectPicker';
import {NumericInput, clampNumericValue, sanitizeNumericDraft} from '../components/NumericInput';
import {subjectAppliesToFolder} from '../data/subjectPresets';
import type {AttendanceRecord, MarkRecord, SemesterId} from '../types/school';
import {compareStudentsByRollThenName, todayISO} from '../utils/ethiopianDate';
import {formatOrdinalRank} from '../utils/transcriptPdf';

interface DraftEntry {
  continuous: string;
  midterm: string;
  finalExam: string;
  absentSkip: boolean;
}

interface CsvPreviewRow {
  lineNumber: number;
  studentId: string;
  fullName: string;
  continuous: number | null;
  midterm: number | null;
  finalExam: number | null;
  total: number;
  status: 'valid' | 'skipped' | 'blocked';
  reason?: string;
}

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const MAX_MARKSHEET_CSV_BYTES = 2 * 1024 * 1024;

function escapeCsvCell(value: string | number): string {
  let str = String(value ?? '');
  if (typeof value === 'string' && FORMULA_PREFIX_RE.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function parseCsvLines(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

function parseScoreCell(
  raw: string,
  max: number,
  label: string,
): {ok: true; value: number | null} | {ok: false; blocked: boolean; error: string} {
  const trimmed = (raw || '').trim();
  if (!trimmed) return {ok: true, value: null};
  if (FORMULA_PREFIX_RE.test(trimmed)) {
    return {
      ok: false,
      blocked: true,
      error: `${label} contains blocked formula characters`,
    };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    return {ok: false, blocked: false, error: `${label} "${trimmed}" is not a valid number`};
  }
  if (num < 0 || num > max) {
    return {ok: false, blocked: false, error: `${label} (${num}) must be between 0 and ${max}`};
  }
  return {ok: true, value: Number(num.toFixed(2))};
}

export const MarksView: React.FC = () => {
  const {
    visibleFolders,
    visibleStudents,
    hasTeacherAssignments,
    getAllowedSubjectsForFolder,
    snapshot,
    settings,
    session,
    isAdmin,
    saveMarksBatch,
    saveAttendanceBatch,
    toggleSemesterLockWithPassword,
    performUndo,
    showToast,
  } = useSchool();

  const [folderId, setFolderId] = useState(visibleFolders[0]?.id || '');
  const [semester, setSemester] = useState<SemesterId>(settings.activeSemester);
  const [attDate, setAttDate] = useState(todayISO());
  const [showQuickAtt, setShowQuickAtt] = useState(false);
  const [draft, setDraft] = useState<Record<string, DraftEntry>>({});
  const [lockModalOpen, setLockModalOpen] = useState(false);
  const [lockPassword, setLockPassword] = useState('');
  const [lockError, setLockError] = useState('');
  const [csvPreviewRows, setCsvPreviewRows] = useState<CsvPreviewRow[] | null>(null);
  const [csvFileName, setCsvFileName] = useState('');
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});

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

  const [subjectId, setSubjectId] = useState(folderSubjects[0]?.id || '');
  const selectedSubject = useMemo(
    () => folderSubjects.find((s) => s.id === subjectId) || folderSubjects[0],
    [folderSubjects, subjectId],
  );
  const effectiveSubjectId = selectedSubject?.id || folderSubjects[0]?.id || '';
  const effectiveFolderId = activeFolder?.id || folderId;

  const weights = selectedSubject?.assessmentWeights || {
    continuous: 40,
    midterm: 20,
    finalExam: 40,
  };
  const passThreshold = selectedSubject?.passThreshold ?? settings.passMark ?? 50;

  const semesterKey = `${settings.academicYear}_${semester}_${effectiveFolderId}_${effectiveSubjectId}`;
  const isLocked = Boolean(
    settings.lockedSemesters[semesterKey] ||
      settings.lockedSemesters[`${settings.academicYear}_${semester}`],
  );

  // Exclude Transferred / Withdrawn / Graduated from active rank tables
  const activeStudents = useMemo(
    () =>
      visibleStudents
        .filter((s) => s.folderId === effectiveFolderId && s.registrationStatus === 'Active')
        .sort(compareStudentsByRollThenName),
    [visibleStudents, effectiveFolderId],
  );

  // Subject-specific attendance % per student
  const subjectAttendancePct = useMemo(() => {
    const stats = new Map<string, {present: number; total: number}>();
    snapshot.attendance.forEach((a) => {
      if (a.folderId !== effectiveFolderId || a.subjectId !== effectiveSubjectId) return;
      const cur = stats.get(a.studentId) || {present: 0, total: 0};
      cur.total += 1;
      if (a.status === 'Present' || a.status === 'Late') cur.present += 1;
      stats.set(a.studentId, cur);
    });
    const out = new Map<string, number | null>();
    activeStudents.forEach((s) => {
      const st = stats.get(s.id);
      out.set(s.id, st && st.total > 0 ? Math.round((st.present / st.total) * 100) : null);
    });
    return out;
  }, [snapshot.attendance, effectiveFolderId, effectiveSubjectId, activeStudents]);

  // Today's subject attendance map
  const todaySubjAtt = useMemo(() => {
    const map = new Map<string, AttendanceRecord['status']>();
    snapshot.attendance.forEach((a) => {
      if (a.folderId === effectiveFolderId && a.subjectId === effectiveSubjectId && a.date === attDate) {
        map.set(a.studentId, a.status);
      }
    });
    return map;
  }, [snapshot.attendance, effectiveFolderId, effectiveSubjectId, attDate]);

  // Grand total, S1/S2/Annual averages per student across all subjects
  const studentSummaryMap = useMemo(() => {
    const byStudent = new Map<
      string,
      {s1Sum: number; s1Count: number; s2Sum: number; s2Count: number}
    >();
    snapshot.marks.forEach((m) => {
      if (
        m.deletedAt ||
        m.absentSkip ||
        m.academicYear !== settings.academicYear ||
        m.folderId !== effectiveFolderId
      ) {
        return;
      }
      const cur = byStudent.get(m.studentId) || {
        s1Sum: 0,
        s1Count: 0,
        s2Sum: 0,
        s2Count: 0,
      };
      if (m.semester === 'S1') {
        cur.s1Sum += m.total;
        cur.s1Count += 1;
      } else {
        cur.s2Sum += m.total;
        cur.s2Count += 1;
      }
      byStudent.set(m.studentId, cur);
    });
    const out = new Map<
      string,
      {
        grandTotal: number;
        s1Avg: number | null;
        s2Avg: number | null;
        annualAvg: number | null;
      }
    >();
    activeStudents.forEach((s) => {
      const e = byStudent.get(s.id);
      if (!e) {
        out.set(s.id, {grandTotal: 0, s1Avg: null, s2Avg: null, annualAvg: null});
        return;
      }
      const s1Avg = e.s1Count > 0 ? Number((e.s1Sum / e.s1Count).toFixed(2)) : null;
      const s2Avg = e.s2Count > 0 ? Number((e.s2Sum / e.s2Count).toFixed(2)) : null;
      const totalCount = e.s1Count + e.s2Count;
      const grandTotal = semester === 'S1' ? e.s1Sum : e.s2Sum;
      const annualAvg =
        s1Avg !== null && s2Avg !== null
          ? Number(((s1Avg + s2Avg) / 2).toFixed(2))
          : totalCount > 0
            ? Number(((e.s1Sum + e.s2Sum) / totalCount).toFixed(2))
            : null;
      out.set(s.id, {grandTotal: Number(grandTotal.toFixed(1)), s1Avg, s2Avg, annualAvg});
    });
    return out;
  }, [snapshot.marks, settings.academicYear, effectiveFolderId, semester, activeStudents]);

  // Rows with tie-aware ordinal ranks (Ungraded / Absent-Skip excluded from rank)
  const rowsWithRank = useMemo(() => {
    const existingMap = new Map<string, MarkRecord>();
    snapshot.marks
      .filter(
        (m) =>
          !m.deletedAt &&
          m.academicYear === settings.academicYear &&
          m.semester === semester &&
          m.folderId === effectiveFolderId &&
          m.subjectId === effectiveSubjectId,
      )
      .forEach((m) => existingMap.set(m.studentId, m));

    const combined = activeStudents.map((st) => {
      const saved = existingMap.get(st.id);
      const edited = draft[st.id];
      const absentSkip = edited?.absentSkip ?? Boolean(saved?.absentSkip);
      const hasSaved = Boolean(saved && !saved.absentSkip);
      const cStr = edited?.continuous ?? (saved && !saved.absentSkip ? String(saved.continuous) : '');
      const mStr = edited?.midterm ?? (saved && !saved.absentSkip ? String(saved.midterm) : '');
      const fStr = edited?.finalExam ?? (saved && !saved.absentSkip ? String(saved.finalExam) : '');
      const hasInput = cStr !== '' || mStr !== '' || fStr !== '';
      const continuous = Number(cStr) || 0;
      const midterm = Number(mStr) || 0;
      const finalExam = Number(fStr) || 0;
      const total = Math.min(100, Number((continuous + midterm + finalExam).toFixed(2)));
      const graded = !absentSkip && (hasInput || hasSaved);
      return {
        student: st,
        cStr,
        mStr,
        fStr,
        continuous,
        midterm,
        finalExam,
        total,
        absentSkip,
        graded,
        passed: graded && total >= passThreshold,
      };
    });

    const gradedSorted = combined
      .filter((r) => r.graded)
      .sort((a, b) => b.total - a.total);

    const rankById = new Map<string, number>();
    let prevTotal: number | null = null;
    let prevRank = 0;
    gradedSorted.forEach((r, idx) => {
      const rank = prevTotal !== null && r.total === prevTotal ? prevRank : idx + 1;
      prevTotal = r.total;
      prevRank = rank;
      rankById.set(r.student.id, rank);
    });

    return combined.map((r) => ({
      ...r,
      rank: r.graded ? rankById.get(r.student.id) : undefined,
      attendancePct: subjectAttendancePct.get(r.student.id) ?? null,
      summary: studentSummaryMap.get(r.student.id),
    }));
  }, [
    activeStudents,
    snapshot.marks,
    settings.academicYear,
    semester,
    effectiveFolderId,
    effectiveSubjectId,
    draft,
    passThreshold,
    subjectAttendancePct,
    studentSummaryMap,
  ]);

  const setStudentField = (
    studentId: string,
    field: 'continuous' | 'midterm' | 'finalExam',
    raw: string,
  ) => {
    if (isLocked) return;
    const cleaned = sanitizeNumericDraft(raw, 'decimal');
    const curRow = rowsWithRank.find((r) => r.student.id === studentId);
    setDraft((prev) => ({
      ...prev,
      [studentId]: {
        continuous: prev[studentId]?.continuous ?? curRow?.cStr ?? '',
        midterm: prev[studentId]?.midterm ?? curRow?.mStr ?? '',
        finalExam: prev[studentId]?.finalExam ?? curRow?.fStr ?? '',
        absentSkip: false,
        [field]: cleaned,
      },
    }));
  };

  const toggleAbsentSkip = (studentId: string) => {
    if (isLocked) return;
    const curRow = rowsWithRank.find((r) => r.student.id === studentId);
    const nextSkip = !curRow?.absentSkip;
    setDraft((prev) => ({
      ...prev,
      [studentId]: {
        continuous: nextSkip ? '' : (prev[studentId]?.continuous ?? curRow?.cStr ?? ''),
        midterm: nextSkip ? '' : (prev[studentId]?.midterm ?? curRow?.mStr ?? ''),
        finalExam: nextSkip ? '' : (prev[studentId]?.finalExam ?? curRow?.fStr ?? ''),
        absentSkip: nextSkip,
      },
    }));
  };

  const handleEnterAdvance = (
    e: React.KeyboardEvent<HTMLInputElement>,
    rowIdx: number,
    col: 'continuous' | 'midterm' | 'finalExam',
  ) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const nextRow = rowsWithRank[rowIdx + 1];
      if (nextRow) {
        const el = inputRefs.current[`${nextRow.student.id}_${col}`];
        el?.focus();
        el?.select();
      } else {
        handleSave();
      }
    }
  };

  const handleSave = () => {
    if (isLocked) return;
    const now = new Date().toISOString();
    const batch: MarkRecord[] = rowsWithRank
      .filter((r) => r.graded || r.absentSkip)
      .map((r) => {
        const continuous = r.absentSkip ? 0 : clampNumericValue(r.continuous, 0, weights.continuous);
        const midterm = r.absentSkip ? 0 : clampNumericValue(r.midterm, 0, weights.midterm);
        const finalExam = r.absentSkip ? 0 : clampNumericValue(r.finalExam, 0, weights.finalExam);
        const total = r.absentSkip
          ? 0
          : Math.min(100, Number((continuous + midterm + finalExam).toFixed(2)));
        return {
          id: `${settings.academicYear}_${semester}_${r.student.id}_${effectiveSubjectId}`,
          studentId: r.student.id,
          folderId: effectiveFolderId,
          subjectId: effectiveSubjectId,
          academicYear: settings.academicYear,
          semester,
          continuous,
          midterm,
          finalExam,
          total,
          absentSkip: r.absentSkip,
          locked: false,
          updatedBy: session.username || 'Admin',
          updatedAt: now,
          deviceId: settings.deviceId,
        };
      });
    saveMarksBatch(batch);
    setDraft({});
    showToast(`Saved ${batch.length} gradebook record(s) for ${selectedSubject?.name || effectiveSubjectId}`);
  };

  const handleExportMarkSheetCsv = () => {
    if (rowsWithRank.length === 0) {
      showToast('No active students in this section to export.');
      return;
    }
    const headers = [
      'Student ID',
      'Roll #',
      'Full Name',
      `Continuous / ${weights.continuous}`,
      `Mid / ${weights.midterm}`,
      `Final / ${weights.finalExam}`,
    ];
    const lines = [headers.map(escapeCsvCell).join(',')];
    rowsWithRank.forEach((r, idx) => {
      const roll = r.student.rollNumber && r.student.rollNumber > 0 ? r.student.rollNumber : idx + 1;
      lines.push(
        [
          escapeCsvCell(r.student.id),
          escapeCsvCell(roll),
          escapeCsvCell(r.student.fullName),
          escapeCsvCell(r.absentSkip ? '' : r.cStr),
          escapeCsvCell(r.absentSkip ? '' : r.mStr),
          escapeCsvCell(r.absentSkip ? '' : r.fStr),
        ].join(','),
      );
    });
    const csvBlob = new Blob([`\uFEFF${lines.join('\r\n')}`], {
      type: 'text/csv;charset=utf-8;',
    });
    const sectionSlug = (activeFolder?.label || effectiveFolderId).replace(/[^A-Za-z0-9]+/g, '_');
    const subjectSlug = (selectedSubject?.code || selectedSubject?.name || effectiveSubjectId).replace(
      /[^A-Za-z0-9]+/g,
      '_',
    );
    const filename = `MarkSheet_${sectionSlug}_${subjectSlug}_${semester}_${settings.academicYear}EC.csv`;
    const url = URL.createObjectURL(csvBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast(`Exported ${filename}`);
  };

  const handleImportMarkSheetFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (isLocked) {
      showToast('Unlock this subject sheet before importing marks.');
      return;
    }
    const isCsv =
      /\.csv$/i.test(file.name) ||
      file.type === 'text/csv' ||
      file.type === 'application/vnd.ms-excel';
    if (!isCsv) {
      showToast('Please select a valid .csv mark-sheet file.');
      return;
    }
    if (file.size <= 0 || file.size > MAX_MARKSHEET_CSV_BYTES) {
      showToast('CSV file must be non-empty and under 2 MB.');
      return;
    }

    try {
      const text = await file.text();
      const parsed = parseCsvLines(text);
      if (parsed.length < 2) {
        showToast('CSV file does not contain any student mark rows.');
        return;
      }

      const headerRow = parsed[0].map((h) => h.trim().toLowerCase());
      const findCol = (patterns: RegExp[], fallback: number): number => {
        const idx = headerRow.findIndex((h) => patterns.some((re) => re.test(h)));
        return idx >= 0 ? idx : fallback;
      };
      const idCol = findCol([/student\s*id/, /^enr/, /^id$/], 0);
      const nameCol = findCol([/full\s*name/, /name/], 2);
      const caCol = findCol([/continuous/, /^ca\b/, /assess/], 3);
      const midCol = findCol([/\bmid\b/, /midterm/], 4);
      const finalCol = findCol([/\bfinal\b/], 5);

      const studentById = new Map<string, (typeof activeStudents)[number]>();
      activeStudents.forEach((s) => studentById.set(s.id.trim().toLowerCase(), s));

      const preview: CsvPreviewRow[] = [];
      for (let i = 1; i < parsed.length; i += 1) {
        const cells = parsed[i];
        const rawId = (cells[idCol] || '').trim();
        const rawName = (cells[nameCol] || '').trim();
        if (!rawId) continue;

        if (FORMULA_PREFIX_RE.test(rawId) || FORMULA_PREFIX_RE.test(rawName)) {
          preview.push({
            lineNumber: i + 1,
            studentId: rawId.slice(0, 32),
            fullName: rawName.slice(0, 48),
            continuous: null,
            midterm: null,
            finalExam: null,
            total: 0,
            status: 'blocked',
            reason: 'Formula injection pattern blocked in text cell',
          });
          continue;
        }

        const matched = studentById.get(rawId.toLowerCase());
        if (!matched) {
          preview.push({
            lineNumber: i + 1,
            studentId: rawId,
            fullName: rawName || 'Unknown',
            continuous: null,
            midterm: null,
            finalExam: null,
            total: 0,
            status: 'skipped',
            reason: 'Student ID not found in active section',
          });
          continue;
        }

        const caRes = parseScoreCell(cells[caCol] || '', weights.continuous, 'CA');
        const midRes = parseScoreCell(cells[midCol] || '', weights.midterm, 'Mid');
        const finalRes = parseScoreCell(cells[finalCol] || '', weights.finalExam, 'Final');

        const failed = [caRes, midRes, finalRes].find((res) => !res.ok) as
          | {ok: false; blocked: boolean; error: string}
          | undefined;
        if (failed) {
          preview.push({
            lineNumber: i + 1,
            studentId: matched.id,
            fullName: matched.fullName,
            continuous: null,
            midterm: null,
            finalExam: null,
            total: 0,
            status: failed.blocked ? 'blocked' : 'skipped',
            reason: failed.error,
          });
          continue;
        }

        const cVal = caRes.ok ? caRes.value : null;
        const mVal = midRes.ok ? midRes.value : null;
        const fVal = finalRes.ok ? finalRes.value : null;
        if (cVal === null && mVal === null && fVal === null) {
          preview.push({
            lineNumber: i + 1,
            studentId: matched.id,
            fullName: matched.fullName,
            continuous: null,
            midterm: null,
            finalExam: null,
            total: 0,
            status: 'skipped',
            reason: 'No scores entered on row',
          });
          continue;
        }

        const total = Math.min(
          100,
          Number(((cVal ?? 0) + (mVal ?? 0) + (fVal ?? 0)).toFixed(2)),
        );
        preview.push({
          lineNumber: i + 1,
          studentId: matched.id,
          fullName: matched.fullName,
          continuous: cVal,
          midterm: mVal,
          finalExam: fVal,
          total,
          status: 'valid',
        });
      }

      if (preview.length === 0) {
        showToast('No matching rows found in CSV file.');
        return;
      }
      setCsvFileName(file.name);
      setCsvPreviewRows(preview);
    } catch {
      showToast('Could not read the selected CSV file.');
    }
  };

  const handleConfirmCsvImport = () => {
    if (!csvPreviewRows || isLocked) return;
    const validRows = csvPreviewRows.filter((r) => r.status === 'valid');
    if (validRows.length === 0) {
      setCsvPreviewRows(null);
      return;
    }
    const now = new Date().toISOString();
    const batch: MarkRecord[] = validRows.map((r) => {
      const continuous = clampNumericValue(r.continuous ?? 0, 0, weights.continuous);
      const midterm = clampNumericValue(r.midterm ?? 0, 0, weights.midterm);
      const finalExam = clampNumericValue(r.finalExam ?? 0, 0, weights.finalExam);
      const total = Math.min(100, Number((continuous + midterm + finalExam).toFixed(2)));
      return {
        id: `${settings.academicYear}_${semester}_${r.studentId}_${effectiveSubjectId}`,
        studentId: r.studentId,
        folderId: effectiveFolderId,
        subjectId: effectiveSubjectId,
        academicYear: settings.academicYear,
        semester,
        continuous,
        midterm,
        finalExam,
        total,
        absentSkip: false,
        locked: false,
        updatedBy: session.username || 'Admin',
        updatedAt: now,
        deviceId: settings.deviceId,
      };
    });
    saveMarksBatch(batch);
    setDraft({});
    setCsvPreviewRows(null);
    setCsvFileName('');
    showToast(`Imported ${batch.length} mark record(s) offline — queued for sync.`);
  };

  const markQuickSubjectAttendance = (
    studentId: string,
    status: AttendanceRecord['status'],
  ) => {
    const now = new Date().toISOString();
    saveAttendanceBatch([
      {
        id: `${attDate}_${effectiveFolderId}_${effectiveSubjectId}_${studentId}`,
        studentId,
        folderId: effectiveFolderId,
        subjectId: effectiveSubjectId,
        date: attDate,
        status,
        recordedBy: session.username || 'Admin',
        updatedAt: now,
        deviceId: settings.deviceId,
      },
    ]);
  };

  const handleConfirmLockToggle = async (e: React.FormEvent) => {
    e.preventDefault();
    setLockError('');
    const res = await toggleSemesterLockWithPassword(semesterKey, !isLocked, lockPassword);
    if (!res.ok) {
      setLockError(res.message);
      return;
    }
    setLockPassword('');
    setLockModalOpen(false);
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
    <div className="space-y-5 max-w-[1440px] mx-auto">
      {/* Controls bar */}
      <div className="bb-card rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div>
          <label className="block text-xs font-medium mb-1">Class Section</label>
          <select
            value={effectiveFolderId}
            onChange={(e) => {
              const nextFolderId = e.target.value;
              setFolderId(nextFolderId);
              setDraft({});
              const nextFolder = visibleFolders.find((f) => f.id === nextFolderId);
              if (nextFolder) {
                const validSubjects = getAllowedSubjectsForFolder(nextFolder.id).filter(
                  (s) =>
                    s.status !== 'archived' &&
                    subjectAppliesToFolder(s, nextFolder.grade, nextFolder.stream, nextFolder.id),
                );
                if (!validSubjects.some((s) => s.id === subjectId)) {
                  setSubjectId(validSubjects[0]?.id || '');
                }
              }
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
          <label className="block text-xs font-medium mb-1">Subject</label>
          <HierarchicalSubjectPicker
            value={effectiveSubjectId}
            onChange={(nextId) => {
              setSubjectId(nextId);
              setDraft({});
            }}
            activeFolder={activeFolder}
            availableSubjects={folderSubjects}
            resetKey={effectiveFolderId}
            ariaLabel="Subject"
          />
        </div>

        <div>
          <label className="block text-xs font-medium mb-1">Semester</label>
          <select
            value={semester}
            onChange={(e) => {
              setSemester(e.target.value as SemesterId);
              setDraft({});
            }}
            className="bb-input w-full"
          >
            <option value="S1">Semester 1</option>
            <option value="S2">Semester 2</option>
          </select>
        </div>

        <div className="flex items-end">
          <button
            type="button"
            onClick={() => setShowQuickAtt((v) => !v)}
            className="bb-btn-secondary w-full inline-flex items-center justify-center gap-1.5 text-xs"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{showQuickAtt ? 'Hide Roll Call' : 'Subject Attendance'}</span>
          </button>
        </div>

        <div className="flex items-end gap-2">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setLockModalOpen(true)}
              className="bb-btn-secondary inline-flex items-center justify-center gap-1.5 text-xs"
              title={isLocked ? 'Unlock marks (password required)' : 'Lock marks (password required)'}
            >
              {isLocked ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
              <span>{isLocked ? 'Unlock' : 'Lock'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleSave}
            disabled={isLocked || rowsWithRank.length === 0}
            className="bb-btn-primary flex-1 inline-flex items-center justify-center gap-1.5 text-xs"
          >
            <Save className="w-4 h-4" />
            <span>Save Marks</span>
          </button>
        </div>
      </div>

      {/* Quick Per-Subject Attendance Panel */}
      {showQuickAtt && (
        <section className="bb-card rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold">
                Per-Subject Attendance · {selectedSubject?.name}
              </h3>
              <p className="text-xs" style={{color: 'var(--text-muted)'}}>
                Tracked independently from homeroom daily attendance.
              </p>
            </div>
            <div className="min-w-[200px]">
              <EthiopianDateInput
                value={attDate}
                onChange={(nextIso) => {
                  if (nextIso) setAttDate(nextIso);
                }}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {activeStudents.map((st) => {
              const stStatus = todaySubjAtt.get(st.id);
              return (
                <div
                  key={st.id}
                  className="p-2.5 rounded-xl border flex items-center justify-between gap-2"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--surface-elevated)',
                  }}
                >
                  <span className="text-xs font-semibold truncate">{st.fullName}</span>
                  <div className="flex gap-1 shrink-0">
                    {(['Present', 'Absent', 'Late', 'Excused'] as const).map((status) => (
                      <button
                        key={status}
                        type="button"
                        onClick={() => markQuickSubjectAttendance(st.id, status)}
                        className="min-h-[34px] px-2 rounded-lg text-[10px] font-bold border transition-colors"
                        style={
                          stStatus === status
                            ? {
                                backgroundColor:
                                  status === 'Absent'
                                    ? 'var(--status-danger-bg)'
                                    : status === 'Late'
                                      ? 'var(--status-warning-bg)'
                                      : 'var(--brand-primary)',
                                color:
                                  status === 'Absent'
                                    ? 'var(--status-danger-text)'
                                    : status === 'Late'
                                      ? 'var(--status-warning-text)'
                                      : '#FFFFFF',
                                borderColor: 'transparent',
                              }
                            : {borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}
                        }
                      >
                        {status[0]}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {isLocked && (
        <div
          className="px-4 py-2.5 rounded-xl border text-xs font-medium"
          style={{
            backgroundColor: 'var(--status-warning-bg)',
            borderColor: 'var(--status-warning-border)',
            color: 'var(--status-warning-text)',
          }}
        >
          This subject sheet is locked. Admin password is required to unlock edits.
        </div>
      )}

      {/* Real-time Gradebook Table */}
      <div className="bb-card rounded-2xl overflow-x-auto">
        <div
          className="px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs"
          style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}
        >
          <span>
            Weights: CA {weights.continuous} / Mid {weights.midterm} / Final {weights.finalExam} · Pass ≥ {passThreshold}% · Press <kbd className="px-1 border rounded">Enter</kbd> to advance row
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportMarkSheetCsv}
              disabled={rowsWithRank.length === 0}
              className="bb-btn-secondary min-h-[34px] px-2.5 text-[11px] inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Offline Mark Sheet (.csv)</span>
            </button>
            <button
              type="button"
              disabled={isLocked || activeStudents.length === 0}
              onClick={() => csvInputRef.current?.click()}
              className="bb-btn-secondary min-h-[34px] px-2.5 text-[11px] inline-flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import Completed Mark Sheet (.csv)</span>
            </button>
            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => void handleImportMarkSheetFile(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={performUndo}
              className="font-semibold hover:underline ml-1"
              style={{color: 'var(--brand-primary)'}}
            >
              Undo Last Change
            </button>
          </div>
        </div>
        <table className="w-full text-left text-sm min-w-[920px]">
          <thead>
            <tr
              className="border-b text-xs"
              style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}
            >
              <th className="py-3 px-4 font-medium">Student & Attendance</th>
              <th className="py-3 px-2 font-medium">CA ({weights.continuous})</th>
              <th className="py-3 px-2 font-medium">Mid ({weights.midterm})</th>
              <th className="py-3 px-2 font-medium">Final ({weights.finalExam})</th>
              <th className="py-3 px-2 font-medium">Skip</th>
              <th className="py-3 px-2 font-medium text-right">Subj Total</th>
              <th className="py-3 px-2 font-medium text-right">Grand</th>
              <th className="py-3 px-2 font-medium text-right">S1 / S2 / Ann</th>
              <th className="py-3 px-2 font-medium text-center">Status</th>
              <th className="py-3 px-4 font-medium text-right">Rank</th>
            </tr>
          </thead>
          <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
            {rowsWithRank.map((r, rowIdx) => (
              <tr key={r.student.id} className={r.absentSkip ? 'opacity-70' : ''}>
                <td className="py-2.5 px-4">
                  <div className="font-semibold truncate max-w-[210px] flex items-center gap-1.5">
                    {r.student.rollNumber ? (
                      <span
                        className="px-1.5 py-0.5 rounded bg-[var(--brand-soft)] text-[10px] font-bold tabular-data shrink-0"
                        style={{color: 'var(--brand-primary)'}}
                      >
                        #{r.student.rollNumber}
                      </span>
                    ) : null}
                    <span className="truncate">{r.student.fullName}</span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] tabular-data mt-0.5">
                    <span style={{color: 'var(--text-muted)'}}>{r.student.id}</span>
                    <span
                      className="font-semibold"
                      style={{
                        color:
                          r.attendancePct === null
                            ? 'var(--text-muted)'
                            : r.attendancePct < 80
                              ? 'var(--status-danger-text)'
                              : 'var(--status-success-text)',
                      }}
                    >
                      Att: {r.attendancePct !== null ? `${r.attendancePct}%` : '—'}
                    </span>
                  </div>
                </td>
                <td className="py-2 px-2">
                  <NumericInput
                    ref={(el) => {
                      inputRefs.current[`${r.student.id}_continuous`] = el;
                    }}
                    inputMode="decimal"
                    allowEmpty
                    min={0}
                    max={weights.continuous}
                    fieldLabel="Continuous Assessment"
                    disabled={isLocked || r.absentSkip}
                    value={r.absentSkip ? '' : r.cStr}
                    placeholder={r.absentSkip ? 'Skip' : '—'}
                    onRawChange={(raw) => setStudentField(r.student.id, 'continuous', raw)}
                    onCommitString={(val) => setStudentField(r.student.id, 'continuous', val)}
                    onKeyDown={(e) => handleEnterAdvance(e, rowIdx, 'continuous')}
                    className="bb-input w-20 tabular-data"
                  />
                </td>
                <td className="py-2 px-2">
                  <NumericInput
                    ref={(el) => {
                      inputRefs.current[`${r.student.id}_midterm`] = el;
                    }}
                    inputMode="decimal"
                    allowEmpty
                    min={0}
                    max={weights.midterm}
                    fieldLabel="Midterm Exam"
                    disabled={isLocked || r.absentSkip}
                    value={r.absentSkip ? '' : r.mStr}
                    placeholder={r.absentSkip ? 'Skip' : '—'}
                    onRawChange={(raw) => setStudentField(r.student.id, 'midterm', raw)}
                    onCommitString={(val) => setStudentField(r.student.id, 'midterm', val)}
                    onKeyDown={(e) => handleEnterAdvance(e, rowIdx, 'midterm')}
                    className="bb-input w-20 tabular-data"
                  />
                </td>
                <td className="py-2 px-2">
                  <NumericInput
                    ref={(el) => {
                      inputRefs.current[`${r.student.id}_finalExam`] = el;
                    }}
                    inputMode="decimal"
                    allowEmpty
                    min={0}
                    max={weights.finalExam}
                    fieldLabel="Final Exam"
                    disabled={isLocked || r.absentSkip}
                    value={r.absentSkip ? '' : r.fStr}
                    placeholder={r.absentSkip ? 'Skip' : '—'}
                    onRawChange={(raw) => setStudentField(r.student.id, 'finalExam', raw)}
                    onCommitString={(val) => setStudentField(r.student.id, 'finalExam', val)}
                    onKeyDown={(e) => handleEnterAdvance(e, rowIdx, 'finalExam')}
                    className="bb-input w-20 tabular-data"
                  />
                </td>
                <td className="py-2 px-2">
                  <button
                    type="button"
                    disabled={isLocked}
                    onClick={() => toggleAbsentSkip(r.student.id)}
                    title="Leave mark pending instead of scoring 0"
                    className="min-h-[38px] px-2 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 border whitespace-nowrap"
                    style={
                      r.absentSkip
                        ? {
                            backgroundColor: 'var(--status-warning-bg)',
                            borderColor: 'var(--status-warning-border)',
                            color: 'var(--status-warning-text)',
                          }
                        : {borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}
                    }
                  >
                    <UserX className="w-3.5 h-3.5" />
                    <span>{r.absentSkip ? 'Skipped' : 'Absent'}</span>
                  </button>
                </td>
                <td
                  className="py-2.5 px-2 text-right font-bold tabular-data"
                  style={{
                    color: !r.graded
                      ? 'var(--text-muted)'
                      : r.passed
                        ? 'var(--brand-primary)'
                        : 'var(--status-danger-text)',
                  }}
                >
                  {r.graded ? r.total.toFixed(1) : '—'}
                </td>
                <td className="py-2.5 px-2 text-right tabular-data text-xs" style={{color: 'var(--text-secondary)'}}>
                  {r.summary && r.summary.grandTotal > 0 ? r.summary.grandTotal.toFixed(1) : '—'}
                </td>
                <td className="py-2.5 px-2 text-right tabular-data text-[11px]" style={{color: 'var(--text-secondary)'}}>
                  {r.summary?.s1Avg !== null && r.summary?.s1Avg !== undefined ? r.summary.s1Avg.toFixed(2) : '—'}
                  {' / '}
                  {r.summary?.s2Avg !== null && r.summary?.s2Avg !== undefined ? r.summary.s2Avg.toFixed(2) : '—'}
                  {' / '}
                  <strong>
                    {r.summary?.annualAvg !== null && r.summary?.annualAvg !== undefined
                      ? r.summary.annualAvg.toFixed(2)
                      : '—'}
                  </strong>
                </td>
                <td className="py-2.5 px-2 text-center text-xs font-semibold">
                  {r.absentSkip ? (
                    <span style={{color: 'var(--status-warning-text)'}}>Pending</span>
                  ) : !r.graded ? (
                    <span style={{color: 'var(--text-muted)'}}>Ungraded</span>
                  ) : r.passed ? (
                    <span style={{color: 'var(--status-success-text)'}}>Pass</span>
                  ) : (
                    <span style={{color: 'var(--status-danger-text)'}}>Fail</span>
                  )}
                </td>
                <td className="py-2.5 px-4 text-right font-bold tabular-data">
                  {r.rank ? formatOrdinalRank(r.rank) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Password-gated Semester Lock modal */}
      {lockModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form onSubmit={handleConfirmLockToggle} className="bb-card w-full max-w-sm rounded-2xl p-6 space-y-4">
            <h3 className="text-base font-bold">
              {isLocked ? 'Unlock Subject Sheet' : 'Lock Subject Sheet'}
            </h3>
            <p className="text-xs" style={{color: 'var(--text-secondary)'}}>
              Enter your Admin password to {isLocked ? 'unlock' : 'lock'} {selectedSubject?.name} ({semester}).
            </p>
            <input
              type="password"
              required
              autoFocus
              value={lockPassword}
              onChange={(e) => setLockPassword(e.target.value)}
              placeholder="Admin password"
              className="bb-input w-full"
            />
            {lockError && (
              <p className="text-xs" style={{color: 'var(--status-danger-text)'}}>{lockError}</p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setLockModalOpen(false);
                  setLockPassword('');
                  setLockError('');
                }}
                className="bb-btn-secondary"
              >
                Cancel
              </button>
              <button type="submit" className="bb-btn-primary">
                Confirm
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Offline CSV Mark-Sheet Import Preview Modal */}
      {csvPreviewRows && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bb-card w-full max-w-3xl rounded-2xl p-5 sm:p-6 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold">
                  Preview Imported Mark Sheet ({csvFileName})
                </h3>
                <p className="text-xs mt-0.5" style={{color: 'var(--text-muted)'}}>
                  {selectedSubject?.name} · {semester} · Bounds: CA 0–{weights.continuous}, Mid 0–{weights.midterm}, Final 0–{weights.finalExam}
                </p>
              </div>
              <div className="text-xs font-semibold tabular-data flex flex-wrap gap-2">
                <span style={{color: 'var(--status-success-text)'}}>
                  {csvPreviewRows.filter((r) => r.status === 'valid').length} valid
                </span>
                <span style={{color: 'var(--status-warning-text)'}}>
                  {csvPreviewRows.filter((r) => r.status === 'skipped').length} skipped
                </span>
                <span style={{color: 'var(--status-danger-text)'}}>
                  {csvPreviewRows.filter((r) => r.status === 'blocked').length} blocked
                </span>
              </div>
            </div>

            <div className="overflow-auto rounded-xl border flex-1" style={{borderColor: 'var(--border-subtle)'}}>
              <table className="w-full text-left text-xs min-w-[600px]">
                <thead>
                  <tr className="border-b" style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}>
                    <th className="py-2 px-3">Row</th>
                    <th className="py-2 px-3">Student ID</th>
                    <th className="py-2 px-3">Full Name</th>
                    <th className="py-2 px-2 text-right">CA</th>
                    <th className="py-2 px-2 text-right">Mid</th>
                    <th className="py-2 px-2 text-right">Final</th>
                    <th className="py-2 px-2 text-right">Total</th>
                    <th className="py-2 px-3">Validation</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
                  {csvPreviewRows.map((row) => (
                    <tr key={`${row.lineNumber}_${row.studentId}`}>
                      <td className="py-2 px-3 tabular-data">{row.lineNumber}</td>
                      <td className="py-2 px-3 tabular-data font-semibold">{row.studentId}</td>
                      <td className="py-2 px-3 truncate max-w-[170px]">{row.fullName}</td>
                      <td className="py-2 px-2 text-right tabular-data">{row.continuous ?? '—'}</td>
                      <td className="py-2 px-2 text-right tabular-data">{row.midterm ?? '—'}</td>
                      <td className="py-2 px-2 text-right tabular-data">{row.finalExam ?? '—'}</td>
                      <td className="py-2 px-2 text-right tabular-data font-bold">
                        {row.status === 'valid' ? row.total.toFixed(1) : '—'}
                      </td>
                      <td className="py-2 px-3">
                        {row.status === 'valid' ? (
                          <span className="font-semibold" style={{color: 'var(--status-success-text)'}}>
                            Ready to save
                          </span>
                        ) : (
                          <span
                            className="font-semibold"
                            style={{
                              color:
                                row.status === 'blocked'
                                  ? 'var(--status-danger-text)'
                                  : 'var(--status-warning-text)',
                            }}
                          >
                            {row.status === 'blocked' ? 'Blocked: ' : 'Skipped: '}
                            {row.reason}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setCsvPreviewRows(null);
                  setCsvFileName('');
                }}
                className="bb-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={csvPreviewRows.filter((r) => r.status === 'valid').length === 0}
                onClick={handleConfirmCsvImport}
                className="bb-btn-primary"
              >
                Save {csvPreviewRows.filter((r) => r.status === 'valid').length} Valid Mark(s)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
