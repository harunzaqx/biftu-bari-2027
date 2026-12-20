import React, {useMemo, useState} from 'react';
import * as XLSX from 'xlsx';
import {
  Archive,
  Download,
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
import {
  ETHIOPIAN_SUBJECT_PRESETS,
  subjectAppliesToFolder,
  type PresetKey,
} from '../data/subjectPresets';
import type {Subject} from '../types/school';
import {pickColumn} from '../utils/excel';
import {getScopesForSubjectDef} from '../utils/subjectDeduplication';

type ScopeKey = 'G9' | 'G10' | 'G11-NAT' | 'G11-SOC' | 'G12-NAT' | 'G12-SOC';

interface ScopeConfig {
  key: ScopeKey;
  label: string;
  grade: number;
  stream: 'General' | 'Natural Science' | 'Social Science';
  presetKey?: PresetKey;
}

const SCOPES: ScopeConfig[] = [
  {key: 'G9', label: 'Grade 9', grade: 9, stream: 'General', presetKey: 'general'},
  {key: 'G10', label: 'Grade 10', grade: 10, stream: 'General', presetKey: 'general'},
  {key: 'G11-NAT', label: 'Grade 11 • Natural', grade: 11, stream: 'Natural Science', presetKey: 'naturalScience'},
  {key: 'G11-SOC', label: 'Grade 11 • Social', grade: 11, stream: 'Social Science', presetKey: 'socialScience'},
  {key: 'G12-NAT', label: 'Grade 12 • Natural', grade: 12, stream: 'Natural Science', presetKey: 'naturalScience'},
  {key: 'G12-SOC', label: 'Grade 12 • Social', grade: 12, stream: 'Social Science', presetKey: 'socialScience'},
];

export const SubjectsView: React.FC = () => {
  const {
    snapshot,
    isAdmin,
    upsertSubject,
    archiveSubject,
    applySubjectPreset,
    assignTeacherToSubjectSection,
    bulkUpsertSubjects,
    openDisclosures,
    toggleDisclosure,
    showToast,
  } = useSchool();

  const [activeScope, setActiveScope] = useState<ScopeKey>('G9');
  const [editing, setEditing] = useState<Subject | 'new' | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [subjectQuery, setSubjectQuery] = useState('');

  const currentScopeConfig = useMemo(
    () => SCOPES.find((s) => s.key === activeScope) || SCOPES[0],
    [activeScope],
  );

  const scopeFolders = useMemo(
    () =>
      snapshot.classFolders.filter(
        (f) =>
          f.grade === currentScopeConfig.grade &&
          (currentScopeConfig.grade <= 10 || f.stream === currentScopeConfig.stream),
      ),
    [snapshot.classFolders, currentScopeConfig],
  );

  const scopedSubjects = useMemo(() => {
    const q = subjectQuery.trim().toLowerCase();
    return snapshot.subjects.filter((s) => {
      if (!showArchived && s.status === 'archived') return false;
      const applies = subjectAppliesToFolder(
        s,
        currentScopeConfig.grade,
        currentScopeConfig.stream,
        scopeFolders[0]?.id,
      );
      if (!applies) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.stream.toLowerCase().includes(q)
      );
    });
  }, [snapshot.subjects, showArchived, subjectQuery, currentScopeConfig, scopeFolders]);

  const totalWeeklyPeriods = useMemo(
    () => scopedSubjects.reduce((acc, s) => acc + (s.weeklyPeriods || 4), 0),
    [scopedSubjects],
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
          const name = pickColumn(r, ['name', 'subject']);
          if (!name) return;
          const code = pickColumn(r, ['code']) || name.slice(0, 3).toUpperCase();
          const id = pickColumn(r, ['subjectId', 'id']) || code;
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
            code,
            name,
            applicableScopes: [],
            grades: targetGrades,
            stream,
            weeklyPeriods: Number(pickColumn(r, ['weeklyPeriods', 'periods'])) || 3,
            passThreshold: Number(pickColumn(r, ['passThreshold', 'pass'])) || 50,
            status: /archived/i.test(pickColumn(r, ['status'])) ? 'archived' : 'active',
            updatedAt: now,
          };
          tempSub.applicableScopes = getScopesForSubjectDef(tempSub);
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
      {/* Sticky Segmented Grade & Stream Scope Selector */}
      <section className="sticky top-0 z-30 bb-card rounded-2xl p-3 shadow-md bg-[var(--surface-card)]">
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-none pb-1">
          {SCOPES.map((sc) => {
            const active = activeScope === sc.key;
            return (
              <button
                key={sc.key}
                type="button"
                onClick={() => setActiveScope(sc.key)}
                className="min-h-[44px] px-4 rounded-xl text-xs font-bold shrink-0 border transition-all"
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
                {sc.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Unified Management Card for Selected Grade/Stream */}
      <section className="bb-card rounded-2xl overflow-hidden">
        <div
          className="px-5 py-4 border-b flex flex-col md:flex-row md:items-center justify-between gap-3"
          style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}}
        >
          <div>
            <h2 className="text-base font-bold" style={{color: 'var(--brand-primary)'}}>
              {currentScopeConfig.label} — Subjects Registry
            </h2>
            <p className="text-xs mt-0.5 tabular-data" style={{color: 'var(--text-secondary)'}}>
              {scopedSubjects.length} active subject(s) · {totalWeeklyPeriods} total weekly periods across {scopeFolders.length} section(s)
            </p>
          </div>

          {isAdmin && (
            <div className="flex flex-wrap gap-2">
              {currentScopeConfig.presetKey && (
                <button
                  type="button"
                  onClick={() => applySubjectPreset(currentScopeConfig.presetKey!)}
                  className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Apply Preset for {currentScopeConfig.label}</span>
                </button>
              )}
              <label className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>Import .xlsx</span>
                <input type="file" accept=".xlsx,.xls,.csv" onChange={importSubjectsExcel} className="hidden" />
              </label>
              <button type="button" onClick={exportSubjectsExcel} className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs">
                <Download className="w-4 h-4" />
                <span>Export .xlsx</span>
              </button>
              <button
                type="button"
                onClick={() => setEditing('new')}
                className="bb-btn-primary inline-flex items-center gap-1.5 text-xs"
              >
                <Plus className="w-4 h-4" />
                <span>+ Add Subject to {currentScopeConfig.label}</span>
              </button>
            </div>
          )}
        </div>

        <div className="p-4 border-b space-y-3" style={{borderColor: 'var(--border-subtle)'}}>
          <SearchBox
            stableKey="scoped-subjects-search"
            value={subjectQuery}
            onChange={setSubjectQuery}
            placeholder={`Search subjects in ${currentScopeConfig.label}...`}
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

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm min-w-[760px]">
            <thead>
              <tr className="border-b text-xs" style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}>
                <th className="py-2.5 px-4 font-medium">Subject & Code</th>
                <th className="py-2.5 px-3 font-medium">Section Staffing Status</th>
                <th className="py-2.5 px-3 font-medium text-right">Weekly Periods</th>
                <th className="py-2.5 px-3 font-medium text-right">Pass %</th>
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
              {scopedSubjects.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-xs" style={{color: 'var(--text-muted)'}}>
                    No subjects found in {currentScopeConfig.label}. Click <strong>Apply Preset</strong> or <strong>+ Add Subject</strong> above.
                  </td>
                </tr>
              ) : (
                scopedSubjects.map((s) => {
                  const staffedInAllSections = scopeFolders.every((f) =>
                    activeTeachers.some(
                      (t) => t.subjects.includes(s.id) && t.assignedFolderIds.includes(f.id),
                    ),
                  );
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
                        {scopeFolders.length === 0 ? (
                          <span style={{color: 'var(--text-muted)'}}>No sections</span>
                        ) : staffedInAllSections ? (
                          <span
                            className="inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold"
                            style={{
                              backgroundColor: 'var(--status-success-bg)',
                              color: 'var(--status-success-text)',
                              borderColor: 'var(--status-success-border)',
                            }}
                          >
                            Assigned (All Sections)
                          </span>
                        ) : (
                          <span
                            className="inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold"
                            style={{
                              backgroundColor: 'var(--status-warning-bg)',
                              color: 'var(--status-warning-text)',
                              borderColor: 'var(--status-warning-border)',
                            }}
                          >
                            Needs Teacher Staffing
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right tabular-data font-semibold">{s.weeklyPeriods}</td>
                      <td className="py-3 px-3 text-right tabular-data">{s.passThreshold ?? 50}%</td>
                      <td className="py-3 px-4 text-right">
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
                              onClick={() => archiveSubject(s.id, s.status !== 'archived')}
                              className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold hover:bg-[var(--brand-soft)] inline-flex items-center gap-1"
                            >
                              {s.status === 'archived' ? (
                                <><RotateCcw className="w-3.5 h-3.5" />Restore</>
                              ) : (
                                <><Archive className="w-3.5 h-3.5" />Archive</>
                              )}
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

      {/* Inline Section × Teacher Assignment Matrix for Scoped Sections */}
      <TreeDisclosure
        id="subjects-matrix"
        title="Section × Teacher Assignment Matrix"
        subtitle="Assign teachers to every section inside this grade & stream scope"
        isOpen={Boolean(openDisclosures['subjects-matrix'])}
        onToggle={() => toggleDisclosure('subjects-matrix')}
        className="bb-card"
      >
        <div className="p-3 space-y-4">
          {scopeFolders.map((folder) => {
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
                    const assigned = activeTeachers.find(
                      (t) => t.subjects.includes(sub.id) && t.assignedFolderIds.includes(folder.id),
                    );
                    return (
                      <div
                        key={sub.id}
                        className="p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs"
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

      {editing && (
        <SubjectModal
          initial={editing === 'new' ? null : editing}
          defaultGrade={currentScopeConfig.grade}
          defaultStream={currentScopeConfig.stream}
          onClose={() => setEditing(null)}
          onSave={(sub) => {
            upsertSubject(sub);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
};

const SubjectModal: React.FC<{
  initial: Subject | null;
  defaultGrade: number;
  defaultStream: 'General' | 'Natural Science' | 'Social Science';
  onClose: () => void;
  onSave: (sub: Omit<Subject, 'updatedAt'> & {id?: string}) => void;
}> = ({initial, defaultGrade, defaultStream, onClose, onSave}) => {
  const [name, setName] = useState(initial?.name || '');
  const [code, setCode] = useState(initial?.code || '');
  const [weeklyPeriods, setWeeklyPeriods] = useState(initial?.weeklyPeriods || 4);
  const [passThreshold, setPassThreshold] = useState(initial?.passThreshold ?? 50);
  const [stream, setStream] = useState<Subject['stream']>(
    (initial?.stream as Subject['stream']) || (defaultGrade >= 11 ? defaultStream : 'All'),
  );
  const [grades, setGrades] = useState<number[]>(initial?.grades || [defaultGrade]);

  const toggleGrade = (g: number) =>
    setGrades((prev) => (prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g].sort()));

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const targetGrades = grades.length ? grades : [defaultGrade];
          const tempSub: Subject = {
            id: initial?.id || code.toUpperCase(),
            code: code.toUpperCase(),
            name: name.trim(),
            applicableScopes: [],
            grades: targetGrades,
            stream,
            weeklyPeriods,
            passThreshold,
            status: initial?.status || 'active',
            updatedAt: new Date().toISOString(),
          };
          tempSub.applicableScopes = getScopesForSubjectDef(tempSub);
          onSave(tempSub);
        }}
        className="bb-card w-full max-w-md rounded-2xl p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-base">
            {initial ? `Edit Subject (${initial.id})` : `Add Subject to Grade ${defaultGrade}`}
          </h3>
          <button type="button" onClick={onClose} className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium mb-1">Subject Name (safe rename preserves ID)</label>
            <input required className="bb-input w-full" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Code</label>
              <input required disabled={Boolean(initial)} className="bb-input w-full uppercase" value={code} onChange={(e) => setCode(e.target.value)} />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Stream Scope</label>
              <select className="bb-input w-full" value={stream} onChange={(e) => setStream(e.target.value as Subject['stream'])}>
                <option value="All">All (Grades 9–12)</option>
                <option value="Natural Science">Natural Science</option>
                <option value="Social Science">Social Science</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Weekly Periods</label>
              <input type="number" min={1} max={12} className="bb-input w-full tabular-data" value={weeklyPeriods} onChange={(e) => setWeeklyPeriods(Number(e.target.value) || 1)} />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Pass %</label>
              <input type="number" min={30} max={90} className="bb-input w-full tabular-data" value={passThreshold} onChange={(e) => setPassThreshold(Number(e.target.value) || 50)} />
            </div>
          </div>
          <div>
            <span className="block text-xs font-medium mb-1">Target Grades</span>
            <div className="flex gap-2">
              {[9, 10, 11, 12].map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => toggleGrade(g)}
                  className="min-h-[40px] flex-1 rounded-xl text-xs font-bold border"
                  style={
                    grades.includes(g)
                      ? {backgroundColor: 'var(--brand-primary)', color: 'var(--text-on-brand)', borderColor: 'var(--brand-primary)'}
                      : {backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}
                  }
                >
                  G{g}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="bb-btn-secondary">Cancel</button>
          <button type="submit" className="bb-btn-primary">Save Subject</button>
        </div>
      </form>
    </div>
  );
};

export default SubjectsView;
