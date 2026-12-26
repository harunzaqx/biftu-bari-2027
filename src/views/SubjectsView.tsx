import React, {useEffect, useMemo, useState} from 'react';
import * as XLSX from 'xlsx';
import {
  Archive,
  Download,
  Layers,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {SearchBox, HighlightText} from '../components/SearchBox';
import {TreeDisclosure} from '../components/TreeDisclosure';
import {useSchool} from '../context/SchoolContext';
import {NumericInput, resolveBoundedNumber} from '../components/NumericInput';
import {
  curriculumGroupsToScopes,
  deriveGradesAndStreamFromGroups,
  getCurriculumGroupForFolder,
  getSubjectPeriodsForFolder,
  subjectAppliesToFolder,
} from '../data/subjectPresets';
import type {CurriculumGroup, Subject} from '../types/school';
import {pickColumn} from '../utils/excel';
import {
  canonicalizeSubjectName,
  inferCanonicalSubjectMeta,
  inferCurriculumGroups,
} from '../utils/subjectDeduplication';

interface GroupOption {
  key: CurriculumGroup;
  label: string;
  shortLabel: string;
  grade: number;
  stream: 'General' | 'Natural Science' | 'Social Science';
}

const GROUPS: GroupOption[] = [
  {
    key: 'G9_10',
    label: 'Grades 9 & 10 (General)',
    shortLabel: 'Grades 9–10',
    grade: 9,
    stream: 'General',
  },
  {
    key: 'G11_12_NATURAL',
    label: 'Grades 11 & 12 Natural',
    shortLabel: 'G11–12 Natural',
    grade: 11,
    stream: 'Natural Science',
  },
  {
    key: 'G11_12_SOCIAL',
    label: 'Grades 11 & 12 Social',
    shortLabel: 'G11–12 Social',
    grade: 11,
    stream: 'Social Science',
  },
];

export const SubjectsView: React.FC = () => {
  const {
    snapshot,
    activeRoute,
    isAdmin,
    upsertSubject,
    archiveSubject,
    deleteSubject,
    applySubjectPreset,
    toggleSubjectSectionScope,
    assignTeacherToSubjectSection,
    bulkUpsertSubjects,
    openDisclosures,
    setDisclosureOpen,
    toggleDisclosure,
    showToast,
  } = useSchool();

  const [activeGroup, setActiveGroup] = useState<CurriculumGroup>('G9_10');
  const [selectedSectionId, setSelectedSectionId] = useState<string>('ALL');
  const [editing, setEditing] = useState<Subject | 'new' | null>(null);
  const [removePromptSubject, setRemovePromptSubject] = useState<Subject | null>(null);
  const [deletePromptSubject, setDeletePromptSubject] = useState<Subject | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [subjectQuery, setSubjectQuery] = useState('');

  useEffect(() => {
    return () => {
      setDisclosureOpen('subjects-matrix', false);
    };
  }, [activeRoute, setDisclosureOpen]);

  const currentGroupConfig = useMemo(
    () => GROUPS.find((g) => g.key === activeGroup) || GROUPS[0],
    [activeGroup],
  );

  const groupFolders = useMemo(
    () =>
      snapshot.classFolders.filter(
        (f) => getCurriculumGroupForFolder(f.grade, f.stream) === activeGroup,
      ),
    [snapshot.classFolders, activeGroup],
  );

  const inspectedFolders = useMemo(
    () =>
      selectedSectionId === 'ALL'
        ? groupFolders
        : groupFolders.filter((f) => f.id === selectedSectionId),
    [groupFolders, selectedSectionId],
  );

  const activeSection = useMemo(
    () =>
      selectedSectionId === 'ALL'
        ? null
        : groupFolders.find((f) => f.id === selectedSectionId) || null,
    [groupFolders, selectedSectionId],
  );

  const scopedSubjects = useMemo(() => {
    const q = subjectQuery.trim().toLowerCase();
    return snapshot.subjects.filter((s) => {
      if (!showArchived && s.status === 'archived') return false;
      const applies = activeSection
        ? subjectAppliesToFolder(s, activeSection.grade, activeSection.stream, activeSection.id)
        : groupFolders.length > 0
          ? groupFolders.some((f) => subjectAppliesToFolder(s, f.grade, f.stream, f.id))
          : Boolean(s.curriculumGroups?.includes(activeGroup));
      if (!applies) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.stream.toLowerCase().includes(q)
      );
    });
  }, [
    snapshot.subjects,
    showArchived,
    subjectQuery,
    activeSection,
    groupFolders,
    activeGroup,
  ]);

  const totalWeeklyPeriods = useMemo(
    () =>
      scopedSubjects.reduce((acc, s) => {
        if (activeSection) {
          return acc + getSubjectPeriodsForFolder(s, activeSection);
        }
        return acc + (s.periodsPerWeekByGroup?.[activeGroup] ?? s.weeklyPeriods ?? 0);
      }, 0),
    [scopedSubjects, activeSection, activeGroup],
  );

  const activeTeachers = useMemo(
    () => snapshot.teachers.filter((t) => !t.deletedAt && t.registrationStatus === 'Active'),
    [snapshot.teachers],
  );

  const exportSubjectsExcel = () => {
    const wb = XLSX.utils.book_new();
    const rows = snapshot.subjects.map((s) => ({
      subjectId: s.id,
      name: s.name,
      code: s.code,
      curriculumGroups: (s.curriculumGroups || inferCurriculumGroups(s)).join(','),
      grades: s.grades.join(','),
      stream: s.stream,
      weeklyPeriods: String(s.weeklyPeriods),
      passThreshold: String(s.passThreshold ?? 50),
      status: s.status || 'active',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, 'Subjects');
    XLSX.writeFile(wb, 'BiftuBari_Subjects.xlsx');
    showToast('Exported BiftuBari_Subjects.xlsx');
  };

  const importSubjectsExcel = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const wb = XLSX.read(new Uint8Array(ev.target?.result as ArrayBuffer), {type: 'array'});
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]], {defval: ''});
        const now = new Date().toISOString();
        const mapped: Subject[] = [];
        rows.forEach((r) => {
          const rawName = pickColumn(r, ['name', 'subject']);
          if (!rawName) return;
          const rawCode = pickColumn(r, ['code']) || rawName.slice(0, 3).toUpperCase();
          const rawId = pickColumn(r, ['subjectId', 'id']) || rawCode;
          const meta = inferCanonicalSubjectMeta({id: rawId, code: rawCode, name: rawName});
          const id = meta.canonicalId || rawId.toUpperCase().replace(/[^A-Z0-9-]/g, '');

          const groupsCol = pickColumn(r, ['curriculumGroups', 'groups']);
          const explicitGroups: CurriculumGroup[] = groupsCol
            ? (groupsCol
                .split(/[,\s]+/)
                .map((x) => x.trim())
                .filter(
                  (x): x is CurriculumGroup =>
                    x === 'G9_10' || x === 'G11_12_NATURAL' || x === 'G11_12_SOCIAL',
                ))
            : [];

          const gradesStr = pickColumn(r, ['grades', 'classes']) || '9,10,11,12';
          const grades = gradesStr
            .split(/[,\s]+/)
            .map((g) => parseInt(g, 10))
            .filter((g) => !Number.isNaN(g));
          const rawStream = pickColumn(r, ['stream']);
          const stream: Subject['stream'] = /natural/i.test(rawStream)
            ? 'Natural Science'
            : /social/i.test(rawStream)
              ? 'Social Science'
              : 'All';
          const targetGrades = grades.length ? grades : [9, 10, 11, 12];
          const tempSub: Subject = {
            id,
            subjectId: id,
            code: meta.canonicalCode || rawCode.toUpperCase(),
            name: canonicalizeSubjectName(rawName),
            curriculumGroups: explicitGroups.length ? explicitGroups : undefined,
            applicableScopes: [],
            grades: targetGrades,
            stream,
            weeklyPeriods: Number(pickColumn(r, ['weeklyPeriods', 'periods'])) || 3,
            passThreshold: Number(pickColumn(r, ['passThreshold', 'pass'])) || 50,
            status: /archived/i.test(pickColumn(r, ['status'])) ? 'archived' : 'active',
            updatedAt: now,
          };
          const inferredGroups = inferCurriculumGroups(tempSub, meta.forcedExcludeGroups);
          const derived = deriveGradesAndStreamFromGroups(inferredGroups);
          tempSub.curriculumGroups = inferredGroups;
          tempSub.applicableScopes = curriculumGroupsToScopes(inferredGroups);
          tempSub.grades = derived.grades;
          tempSub.stream = derived.stream;
          mapped.push(tempSub);
        });
        bulkUpsertSubjects(mapped);
      } catch {
        showToast('Could not parse subjects Excel file.');
      }
    };
    reader.readAsArrayBuffer(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-5 max-w-7xl mx-auto">
      {/* Sticky 3-Group Curriculum Selector + Section Scope Selector */}
      <section className="sticky top-0 z-30 bb-card rounded-2xl p-3 shadow-md bg-[var(--surface-card)] space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 overflow-x-auto scrollbar-none pb-0.5">
            {GROUPS.map((grp) => {
              const active = activeGroup === grp.key;
              return (
                <button
                  key={grp.key}
                  type="button"
                  onClick={() => {
                    setActiveGroup(grp.key);
                    setSelectedSectionId('ALL');
                  }}
                  className="min-h-[44px] px-3.5 rounded-xl text-xs font-bold shrink-0 border transition-all whitespace-nowrap"
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--brand-primary)',
                          color: 'var(--text-on-brand)',
                          borderColor: 'var(--brand-primary)',
                        }
                      : {
                          backgroundColor: 'var(--surface-elevated)',
                          color: 'var(--text-secondary)',
                          borderColor: 'var(--border-subtle)',
                        }
                  }
                >
                  {grp.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label
              htmlFor="subjects-section-scope"
              className="text-[11px] font-semibold whitespace-nowrap hidden sm:inline"
              style={{color: 'var(--text-muted)'}}
            >
              Section Scope
            </label>
            <select
              id="subjects-section-scope"
              value={selectedSectionId}
              onChange={(e) => setSelectedSectionId(e.target.value)}
              className="bb-input text-xs min-h-[44px] w-full sm:w-52"
              aria-label="Filter by section scope"
            >
              <option value="ALL">All paired group sections ({groupFolders.length})</option>
              {groupFolders.map((f) => (
                <option key={f.id} value={f.id}>
                  Section only: {f.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Unified Shared Catalog Management Card */}
      <section className="bb-card rounded-2xl overflow-hidden">
        <div
          className="px-4 sm:px-5 py-4 border-b flex flex-col lg:flex-row lg:items-center justify-between gap-3"
          style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-bold" style={{color: 'var(--brand-primary)'}}>
                {activeSection
                  ? `${activeSection.label} — Subject Catalog`
                  : `${currentGroupConfig.label} — Shared Subject Catalog`}
              </h2>
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--brand-soft)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--brand-primary)',
                }}
              >
                <Layers className="w-3 h-3" />
                One canonical record per subject
              </span>
            </div>
            <p className="text-xs mt-1 tabular-data" style={{color: 'var(--text-secondary)'}}>
              {scopedSubjects.length} active subject(s) · {totalWeeklyPeriods} weekly periods · Shared across{' '}
              {activeSection ? activeSection.label : `${groupFolders.length} paired section(s)`}
            </p>
          </div>

          {isAdmin && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => applySubjectPreset(activeGroup)}
                className="bb-btn-secondary min-h-[44px] inline-flex items-center gap-1.5 text-xs whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Apply {currentGroupConfig.shortLabel} Preset</span>
              </button>
              <label className="bb-btn-secondary min-h-[44px] inline-flex items-center gap-1.5 text-xs cursor-pointer whitespace-nowrap">
                <Upload className="w-4 h-4" />
                <span>Import .xlsx</span>
                <input type="file" accept=".xlsx,.xls,.csv" onChange={importSubjectsExcel} className="hidden" />
              </label>
              <button
                type="button"
                onClick={exportSubjectsExcel}
                className="bb-btn-secondary min-h-[44px] inline-flex items-center gap-1.5 text-xs whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                <span>Export .xlsx</span>
              </button>
              <button
                type="button"
                onClick={() => setEditing('new')}
                className="bb-btn-primary min-h-[44px] inline-flex items-center gap-1.5 text-xs whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>Add Subject</span>
              </button>
            </div>
          )}
        </div>

        <div className="p-4 border-b space-y-3" style={{borderColor: 'var(--border-subtle)'}}>
          <SearchBox
            stableKey="scoped-subjects-search"
            value={subjectQuery}
            onChange={setSubjectQuery}
            placeholder={`Search subjects in ${activeSection ? activeSection.label : currentGroupConfig.label}...`}
            ariaLabel="Search scoped subjects"
            actions={
              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                className="shrink-0 min-h-[44px] px-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-xs font-semibold text-[var(--brand-accent)] hover:bg-[var(--brand-soft)] transition-colors whitespace-nowrap"
              >
                {showArchived ? 'Hide Archived' : 'Show Archived'}
              </button>
            }
          />
        </div>

        {/* Mobile Stacked Card Layout (< 640px) — Zero Cramped Columns or Clipped Badges */}
        <div className="sm:hidden divide-y" style={{borderColor: 'var(--border-subtle)'}}>
          {scopedSubjects.length === 0 ? (
            <div className="p-6 text-center text-xs" style={{color: 'var(--text-muted)'}}>
              No subjects found for this scope. Tap <strong>Apply Preset</strong> or <strong>Add Subject</strong> above.
            </div>
          ) : (
            scopedSubjects.map((s) => {
              const targetFolders = inspectedFolders.length > 0 ? inspectedFolders : groupFolders;
              const staffedCount = targetFolders.filter((f) =>
                activeTeachers.some(
                  (t) =>
                    (t.subjectSectionPairs?.includes(`${s.id}::${f.id}`) ||
                      (t.subjects.includes(s.id) && t.assignedFolderIds.includes(f.id))),
                ),
              ).length;
              const staffedAll = targetFolders.length > 0 && staffedCount === targetFolders.length;
              const periodVal = activeSection
                ? getSubjectPeriodsForFolder(s, activeSection)
                : s.periodsPerWeekByGroup?.[activeGroup] ?? s.weeklyPeriods;

              return (
                <div
                  key={s.id}
                  className={`p-4 space-y-2.5 ${s.status === 'archived' ? 'opacity-60' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-sm leading-snug break-words">
                        <HighlightText text={s.name} query={subjectQuery} />
                      </div>
                      <div className="text-xs font-mono mt-0.5 tabular-data" style={{color: 'var(--text-secondary)'}}>
                        {s.code} · {periodVal} periods/wk · Pass {s.passThreshold ?? 50}%
                      </div>
                    </div>
                    <span
                      className="inline-flex items-center px-2 py-1 rounded-md border text-[11px] font-semibold whitespace-nowrap shrink-0"
                      style={
                        staffedAll
                          ? {
                              backgroundColor: 'var(--status-success-bg)',
                              color: 'var(--status-success-text)',
                              borderColor: 'var(--status-success-border)',
                            }
                          : {
                              backgroundColor: 'var(--status-warning-bg)',
                              color: 'var(--status-warning-text)',
                              borderColor: 'var(--status-warning-border)',
                            }
                      }
                    >
                      {staffedAll
                        ? 'Staffed'
                        : `${staffedCount}/${targetFolders.length} Staffed`}
                    </span>
                  </div>

                  {isAdmin && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setEditing(s)}
                        className="bb-btn-secondary min-h-[40px] px-3 text-xs font-semibold flex-1"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setRemovePromptSubject(s)}
                        className="bb-btn-secondary min-h-[40px] px-3 text-xs font-semibold inline-flex items-center justify-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Scope</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => archiveSubject(s.id, s.status !== 'archived')}
                        className="bb-btn-secondary min-h-[40px] px-3 text-xs font-semibold inline-flex items-center justify-center gap-1"
                      >
                        {s.status === 'archived' ? (
                          <><RotateCcw className="w-3.5 h-3.5" />Restore</>
                        ) : (
                          <><Archive className="w-3.5 h-3.5" />Archive</>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletePromptSubject(s)}
                        className="bb-btn-secondary min-h-[40px] px-3 text-xs font-semibold inline-flex items-center justify-center gap-1"
                        style={{
                          color: 'var(--status-danger-text)',
                          borderColor: 'var(--status-danger-border)',
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Subject</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Table Layout (>= 640px) */}
        <div className="hidden sm:block overflow-x-auto">
          <table className="w-full text-left text-sm min-w-[740px]">
            <thead>
              <tr className="border-b text-xs" style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}>
                <th className="py-2.5 px-4 font-medium">Subject &amp; Code</th>
                <th className="py-2.5 px-3 font-medium">Shared Curriculum Groups</th>
                <th className="py-2.5 px-3 font-medium">Section Staffing</th>
                <th className="py-2.5 px-3 font-medium text-right">Weekly Periods</th>
                <th className="py-2.5 px-3 font-medium text-right">Pass %</th>
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
              {scopedSubjects.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-xs" style={{color: 'var(--text-muted)'}}>
                    No subjects found in this scope. Click <strong>Apply Preset</strong> or <strong>Add Subject</strong> above.
                  </td>
                </tr>
              ) : (
                scopedSubjects.map((s) => {
                  const targetFolders = inspectedFolders.length > 0 ? inspectedFolders : groupFolders;
                  const staffedCount = targetFolders.filter((f) =>
                    activeTeachers.some(
                      (t) =>
                        (t.subjectSectionPairs?.includes(`${s.id}::${f.id}`) ||
                          (t.subjects.includes(s.id) && t.assignedFolderIds.includes(f.id))),
                    ),
                  ).length;
                  const staffedAll = targetFolders.length > 0 && staffedCount === targetFolders.length;
                  const periodVal = activeSection
                    ? getSubjectPeriodsForFolder(s, activeSection)
                    : s.periodsPerWeekByGroup?.[activeGroup] ?? s.weeklyPeriods;
                  const groups = s.curriculumGroups || inferCurriculumGroups(s);
                  const isSectionOnlyIncluded =
                    activeSection &&
                    s.includedSectionIds?.includes(activeSection.id) &&
                    !groups.includes(activeGroup);

                  return (
                    <tr key={s.id} className={s.status === 'archived' ? 'opacity-60' : ''}>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-sm">
                          <HighlightText text={s.name} query={subjectQuery} />
                          <span className="ml-2 font-mono text-xs tabular-data" style={{color: 'var(--text-secondary)'}}>
                            [{s.code}]
                          </span>
                        </div>
                        {s.status === 'archived' && (
                          <span className="text-[11px]" style={{color: 'var(--text-muted)'}}>(Archived)</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-xs">
                        <div className="flex flex-wrap gap-1">
                          {groups.map((g) => (
                            <span
                              key={g}
                              className="inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-semibold whitespace-nowrap"
                              style={{
                                backgroundColor: 'var(--surface-elevated)',
                                borderColor: 'var(--border-subtle)',
                                color: 'var(--text-secondary)',
                              }}
                            >
                              {g === 'G9_10'
                                ? 'G9–10'
                                : g === 'G11_12_NATURAL'
                                  ? 'G11–12 Nat'
                                  : 'G11–12 Soc'}
                            </span>
                          ))}
                          {isSectionOnlyIncluded && activeSection && (
                            <span
                              className="inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-semibold whitespace-nowrap"
                              style={{
                                backgroundColor: 'var(--brand-soft)',
                                borderColor: 'var(--border-subtle)',
                                color: 'var(--brand-primary)',
                              }}
                            >
                              +{activeSection.id}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-xs">
                        {targetFolders.length === 0 ? (
                          <span style={{color: 'var(--text-muted)'}}>No sections</span>
                        ) : staffedAll ? (
                          <span
                            className="inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap"
                            style={{
                              backgroundColor: 'var(--status-success-bg)',
                              color: 'var(--status-success-text)',
                              borderColor: 'var(--status-success-border)',
                            }}
                          >
                            Assigned ({staffedCount}/{targetFolders.length})
                          </span>
                        ) : (
                          <span
                            className="inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap"
                            style={{
                              backgroundColor: 'var(--status-warning-bg)',
                              color: 'var(--status-warning-text)',
                              borderColor: 'var(--status-warning-border)',
                            }}
                          >
                            Staffed {staffedCount}/{targetFolders.length}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right tabular-data font-semibold whitespace-nowrap">
                        {periodVal}
                      </td>
                      <td className="py-3 px-3 text-right tabular-data whitespace-nowrap">
                        {s.passThreshold ?? 50}%
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {isAdmin && (
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditing(s)}
                              className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold hover:bg-[var(--brand-soft)]"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setRemovePromptSubject(s)}
                              className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold hover:bg-[var(--brand-soft)]"
                            >
                              Remove
                            </button>
                            <button
                              type="button"
                              onClick={() => archiveSubject(s.id, s.status !== 'archived')}
                              className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold hover:bg-[var(--brand-soft)] inline-flex items-center gap-1"
                            >
                              {s.status === 'archived' ? (
                                <><RotateCcw className="w-3.5 h-3.5" />Restore</>
                              ) : (
                                <><Archive className="w-3.5 h-3.5" />Archive</>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletePromptSubject(s)}
                              className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold hover:bg-[var(--status-danger-bg)] inline-flex items-center gap-1"
                              style={{color: 'var(--status-danger-text)'}}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Collapsible Section × Teacher Assignment Matrix (Auto-Collapsed on Load & Navigation) */}
      <TreeDisclosure
        id="subjects-matrix"
        title="Section × Teacher Assignment Matrix"
        subtitle={`Assign teachers independently for each section in ${activeSection ? activeSection.label : currentGroupConfig.label}`}
        isOpen={Boolean(openDisclosures['subjects-matrix'])}
        onToggle={() => toggleDisclosure('subjects-matrix')}
        className="bb-card"
      >
        <div className="p-3 space-y-4">
          {inspectedFolders.map((folder) => {
            const applicable = snapshot.subjects.filter((s) =>
              subjectAppliesToFolder(s, folder.grade, folder.stream, folder.id),
            );
            return (
              <div key={folder.id} className="space-y-2">
                <div className="text-xs font-bold" style={{color: 'var(--brand-primary)'}}>
                  {folder.label}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {applicable.map((sub) => {
                    const assigned =
                      activeTeachers.find((t) =>
                        t.subjectSectionPairs?.includes(`${sub.id}::${folder.id}`),
                      ) ||
                      activeTeachers.find(
                        (t) =>
                          t.subjects.includes(sub.id) && t.assignedFolderIds.includes(folder.id),
                      );
                    return (
                      <div
                        key={sub.id}
                        className="p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs min-w-0"
                        style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}
                      >
                        <span className="font-semibold truncate">{sub.name}</span>
                        <select
                          aria-label={`Teacher for ${sub.name} in ${folder.label}`}
                          disabled={!isAdmin}
                          value={assigned?.id || ''}
                          onChange={(e) => {
                            if (e.target.value) {
                              assignTeacherToSubjectSection(sub.id, folder.id, e.target.value);
                            }
                          }}
                          className="bb-input text-xs min-h-[36px] py-1 max-w-[140px]"
                        >
                          <option value="">Unstaffed</option>
                          {activeTeachers.map((t) => (
                            <option key={t.id} value={t.id}>{t.fullName}</option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </TreeDisclosure>

      {/* Add / Edit Subject Modal */}
      {editing && (
        <SubjectModal
          initial={editing === 'new' ? null : editing}
          defaultGroup={activeGroup}
          activeSection={activeSection}
          groupFolders={groupFolders}
          onClose={() => setEditing(null)}
          onSave={(sub) => {
            upsertSubject(sub);
            setEditing(null);
          }}
        />
      )}

      {/* Remove from Scope Confirmation Modal ("This section only" vs "Apply to paired group") */}
      {removePromptSubject && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Remove Subject from Scope"
        >
          <div className="bb-card w-full max-w-md rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-base">
                Remove {removePromptSubject.name}
              </h3>
              <button
                type="button"
                onClick={() => setRemovePromptSubject(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs leading-relaxed" style={{color: 'var(--text-secondary)'}}>
              Choose whether to remove <strong>{removePromptSubject.name}</strong> from a single section or from the entire{' '}
              <strong>{currentGroupConfig.label}</strong> group. Historical marks and transcripts remain safely preserved.
            </p>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  toggleSubjectSectionScope(removePromptSubject.id, {
                    mode: 'remove-group',
                    group: activeGroup,
                  });
                  setRemovePromptSubject(null);
                }}
                className="w-full bb-btn-primary min-h-[44px] text-xs justify-center"
              >
                Apply to Paired Group ({currentGroupConfig.label})
              </button>
              {activeSection ? (
                <button
                  type="button"
                  onClick={() => {
                    toggleSubjectSectionScope(removePromptSubject.id, {
                      mode: 'exclude-section',
                      folderId: activeSection.id,
                      group: activeGroup,
                    });
                    setRemovePromptSubject(null);
                  }}
                  className="w-full bb-btn-secondary min-h-[44px] text-xs justify-center"
                >
                  This Section Only ({activeSection.label})
                </button>
              ) : (
                groupFolders.length > 0 && (
                  <div className="pt-1 space-y-1.5">
                    <div className="text-[11px] font-semibold" style={{color: 'var(--text-muted)'}}>
                      Or exclude from a single section only:
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {groupFolders.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => {
                            toggleSubjectSectionScope(removePromptSubject.id, {
                              mode: 'exclude-section',
                              folderId: f.id,
                              group: activeGroup,
                            });
                            setRemovePromptSubject(null);
                          }}
                          className="bb-btn-secondary min-h-[38px] px-2.5 text-[11px]"
                        >
                          {f.id} only
                        </button>
                      ))}
                    </div>
                  </div>
                )
              )}
            </div>
          </div>
        </div>
      )}

      {/* Delete Subject Confirmation Modal (blocks hard delete when marks exist) */}
      {isAdmin && deletePromptSubject && (() => {
        const markCount = snapshot.marks.filter(
          (m) => m.subjectId === deletePromptSubject.id && !m.deletedAt,
        ).length;
        return (
          <div
            className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
            role="alertdialog"
            aria-modal="true"
            aria-label="Delete Subject Confirmation"
            onClick={() => setDeletePromptSubject(null)}
          >
            <div
              className="bb-card w-full max-w-md rounded-2xl p-6 space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold text-base">
                  Delete Subject: {deletePromptSubject.name}
                </h3>
                <button
                  type="button"
                  onClick={() => setDeletePromptSubject(null)}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]"
                  aria-label="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              {markCount > 0 ? (
                <>
                  <p className="text-xs leading-relaxed" style={{color: 'var(--text-secondary)'}}>
                    <strong>{deletePromptSubject.name}</strong> has <strong>{markCount}</strong> recorded mark entry(ies). To protect historical student transcripts and report cards, it cannot be permanently deleted. Archive it instead to hide it from active rosters while keeping all grades intact.
                  </p>
                  <div className="flex gap-2 justify-end">
                    <button
                      type="button"
                      onClick={() => setDeletePromptSubject(null)}
                      className="bb-btn-secondary min-h-[44px] px-4 text-xs"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        archiveSubject(deletePromptSubject.id, true);
                        setDeletePromptSubject(null);
                      }}
                      className="bb-btn-primary min-h-[44px] px-4 text-xs inline-flex items-center gap-1.5"
                    >
                      <Archive className="w-4 h-4" />
                      <span>Archive Subject</span>
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-xs leading-relaxed" style={{color: 'var(--text-secondary)'}}>
                    No marks are recorded for <strong>{deletePromptSubject.name}</strong> ({deletePromptSubject.code}). Permanently delete this subject from the school catalog?
                  </p>
                  <div className="flex gap-2 justify-end">
                    <button
                      type="button"
                      onClick={() => setDeletePromptSubject(null)}
                      className="bb-btn-secondary min-h-[44px] px-4 text-xs"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        deleteSubject(deletePromptSubject.id);
                        setDeletePromptSubject(null);
                      }}
                      className="min-h-[44px] px-4 rounded-xl text-xs font-bold border"
                      style={{
                        backgroundColor: 'var(--status-danger-text)',
                        color: '#FFFFFF',
                        borderColor: 'var(--status-danger-text)',
                      }}
                    >
                      Delete Subject
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
};

const SubjectModal: React.FC<{
  initial: Subject | null;
  defaultGroup: CurriculumGroup;
  activeSection: {id: string; label: string} | null;
  groupFolders: Array<{id: string; label: string}>;
  onClose: () => void;
  onSave: (sub: Omit<Subject, 'updatedAt'> & {id?: string}) => void;
}> = ({initial, defaultGroup, activeSection, onClose, onSave}) => {
  const initialGroups = initial
    ? initial.curriculumGroups && initial.curriculumGroups.length > 0
      ? initial.curriculumGroups
      : inferCurriculumGroups(initial)
    : [defaultGroup];

  const [name, setName] = useState(initial?.name || '');
  const [code, setCode] = useState(initial?.code || '');
  const defaultPeriods =
    initial?.periodsPerWeekByGroup?.[defaultGroup] ?? initial?.weeklyPeriods ?? 4;
  const defaultPass = initial?.passThreshold ?? 50;
  const [weeklyPeriodsDraft, setWeeklyPeriodsDraft] = useState(String(defaultPeriods));
  const [passThresholdDraft, setPassThresholdDraft] = useState(String(defaultPass));
  const [numError, setNumError] = useState<string | null>(null);
  const [groups, setGroups] = useState<CurriculumGroup[]>(initialGroups);
  const [scopeMode, setScopeMode] = useState<'group' | 'section'>(
    !initial && activeSection ? 'section' : 'group',
  );

  const toggleGroup = (g: CurriculumGroup) =>
    setGroups((prev) => (prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g]));

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const cleanName = canonicalizeSubjectName(name.trim());
          const cleanCode = code.trim().toUpperCase();
          const resolvedPeriods = resolveBoundedNumber(weeklyPeriodsDraft, {
            min: 1,
            max: 12,
            defaultValue: defaultPeriods,
          }).value;
          const resolvedPass = resolveBoundedNumber(passThresholdDraft, {
            min: 30,
            max: 90,
            defaultValue: defaultPass,
          }).value;
          const meta = inferCanonicalSubjectMeta({
            id: initial?.id || cleanCode,
            code: cleanCode,
            name: cleanName,
          });
          const canonicalId = initial?.id || meta.canonicalId || cleanCode;

          if (!initial && scopeMode === 'section' && activeSection) {
            const tempSub: Subject = {
              id: canonicalId,
              subjectId: canonicalId,
              code: cleanCode || meta.canonicalCode,
              name: cleanName,
              curriculumGroups: [],
              applicableScopes: [],
              includedSectionIds: [activeSection.id],
              excludedSectionIds: [],
              grades: [],
              stream: 'All',
              weeklyPeriods: resolvedPeriods,
              passThreshold: resolvedPass,
              status: 'active',
              updatedAt: new Date().toISOString(),
            };
            onSave(tempSub);
            return;
          }

          const targetGroups = (groups.length ? groups : [defaultGroup]).filter(
            (g) => !meta.forcedExcludeGroups.includes(g),
          );
          const finalGroups = targetGroups.length ? targetGroups : [defaultGroup];
          const derived = deriveGradesAndStreamFromGroups(finalGroups);

          const nextByGroup: Partial<Record<CurriculumGroup, number>> = {
            ...(initial?.periodsPerWeekByGroup || {}),
            [defaultGroup]: resolvedPeriods,
          };

          const tempSub: Subject = {
            id: canonicalId,
            subjectId: canonicalId,
            code: cleanCode || meta.canonicalCode,
            name: cleanName,
            curriculumGroups: finalGroups,
            applicableScopes: curriculumGroupsToScopes(finalGroups),
            periodsPerWeekByGroup: nextByGroup,
            includedSectionIds: initial?.includedSectionIds || [],
            excludedSectionIds: (initial?.excludedSectionIds || []).filter((id) =>
              activeSection ? id !== activeSection.id : true,
            ),
            grades: derived.grades,
            stream: derived.stream,
            weeklyPeriods: resolvedPeriods,
            passThreshold: resolvedPass,
            status: initial?.status || 'active',
            updatedAt: new Date().toISOString(),
          };
          onSave(tempSub);
        }}
        className="bb-card w-full max-w-md rounded-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-base">
            {initial ? `Edit Subject (${initial.id})` : 'Add Canonical Subject'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium mb-1">Subject Name (canonical shared catalog)</label>
            <input
              required
              className="bb-input w-full"
              placeholder="e.g., Applied Mathematics"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Code</label>
              <input
                required
                disabled={Boolean(initial)}
                className="bb-input w-full uppercase"
                placeholder="e.g., MATH"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Weekly Periods (1–12)</label>
              <NumericInput
                inputMode="numeric"
                min={1}
                max={12}
                defaultValue={defaultPeriods}
                fieldLabel="Weekly Periods"
                className="bb-input w-full tabular-data"
                placeholder="e.g., 5"
                value={weeklyPeriodsDraft}
                onRawChange={setWeeklyPeriodsDraft}
                onCommitNumber={(val) => setWeeklyPeriodsDraft(String(val))}
                onValidationError={setNumError}
              />
            </div>
            <div className="col-span-2">
              <label className="block text-xs font-medium mb-1">Pass Threshold % (30–90)</label>
              <NumericInput
                inputMode="numeric"
                min={30}
                max={90}
                defaultValue={defaultPass}
                fieldLabel="Pass Threshold %"
                className="bb-input w-full tabular-data"
                placeholder="e.g., 50"
                value={passThresholdDraft}
                onRawChange={setPassThresholdDraft}
                onCommitNumber={(val) => setPassThresholdDraft(String(val))}
                onValidationError={setNumError}
              />
            </div>
          </div>
          {numError && (
            <p className="text-[11px] font-medium" role="status" style={{color: 'var(--status-warning-text)'}}>
              {numError}
            </p>
          )}

          {!initial && activeSection && (
            <div className="rounded-xl border p-3 space-y-2" style={{borderColor: 'var(--border-subtle)', backgroundColor: 'var(--surface-elevated)'}}>
              <div className="text-xs font-semibold">Application Scope</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setScopeMode('section')}
                  className="min-h-[40px] px-2.5 rounded-lg text-xs font-bold border"
                  style={
                    scopeMode === 'section'
                      ? {backgroundColor: 'var(--brand-primary)', color: 'var(--text-on-brand)', borderColor: 'var(--brand-primary)'}
                      : {backgroundColor: 'var(--surface-card)', borderColor: 'var(--border-subtle)'}
                  }
                >
                  This section only ({activeSection.id})
                </button>
                <button
                  type="button"
                  onClick={() => setScopeMode('group')}
                  className="min-h-[40px] px-2.5 rounded-lg text-xs font-bold border"
                  style={
                    scopeMode === 'group'
                      ? {backgroundColor: 'var(--brand-primary)', color: 'var(--text-on-brand)', borderColor: 'var(--brand-primary)'}
                      : {backgroundColor: 'var(--surface-card)', borderColor: 'var(--border-subtle)'}
                  }
                >
                  Apply to paired group
                </button>
              </div>
            </div>
          )}

          {scopeMode === 'group' && (
            <div>
              <span className="block text-xs font-medium mb-1.5">Shared Curriculum Groups</span>
              <div className="space-y-1.5">
                {GROUPS.map((g) => {
                  const selected = groups.includes(g.key);
                  return (
                    <button
                      key={g.key}
                      type="button"
                      onClick={() => toggleGroup(g.key)}
                      className="w-full min-h-[40px] px-3 rounded-xl text-xs font-bold border text-left flex items-center justify-between"
                      style={
                        selected
                          ? {backgroundColor: 'var(--brand-primary)', color: 'var(--text-on-brand)', borderColor: 'var(--brand-primary)'}
                          : {backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}
                      }
                    >
                      <span>{g.label}</span>
                      <span>{selected ? 'Active' : 'Off'}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="bb-btn-secondary min-h-[44px]">Cancel</button>
          <button type="submit" className="bb-btn-primary min-h-[44px]">Save Subject</button>
        </div>
      </form>
    </div>
  );
};

export default SubjectsView;
