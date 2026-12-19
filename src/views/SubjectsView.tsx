import React, {useMemo, useState} from 'react';
import * as XLSX from 'xlsx';
import {Archive, Download, Plus, RotateCcw, Sparkles, Upload, X} from 'lucide-react';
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

  const [editing, setEditing] = useState<Subject | 'new' | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [subjectQuery, setSubjectQuery] = useState('');

  const visibleSubjects = useMemo(() => {
    const q = subjectQuery.trim().toLowerCase();
    return snapshot.subjects.filter((s) => {
      if (!showArchived && s.status === 'archived') return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.stream.toLowerCase().includes(q)
      );
    });
  }, [snapshot.subjects, showArchived, subjectQuery]);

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
          mapped.push({
            id,
            subjectId: id,
            code,
            name,
            grades: grades.length ? grades : [9, 10, 11, 12],
            stream,
            weeklyPeriods: Number(pickColumn(r, ['weeklyPeriods', 'periods'])) || 3,
            passThreshold: Number(pickColumn(r, ['passThreshold', 'pass'])) || 50,
            status: /archived/i.test(pickColumn(r, ['status'])) ? 'archived' : 'active',
            updatedAt: now,
          });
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
      {/* One-tap Ethiopian Secondary Subject Presets */}
      <section className="bb-card rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold">Ethiopian Secondary Subject Presets</h2>
            <p className="text-xs" style={{color: 'var(--text-muted)'}}>
              One-tap idempotent presets sync live to gradebooks, per-subject attendance, timetable, and transcripts.
            </p>
          </div>
          {isAdmin && (
            <div className="flex flex-wrap gap-2">
              <label className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>Import .xlsx</span>
                <input type="file" accept=".xlsx,.xls,.csv" onChange={importSubjectsExcel} className="hidden" />
              </label>
              <button type="button" onClick={exportSubjectsExcel} className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs">
                <Download className="w-4 h-4" />
                <span>Export .xlsx</span>
              </button>
              <button type="button" onClick={() => setEditing('new')} className="bb-btn-primary inline-flex items-center gap-1.5 text-xs">
                <Plus className="w-4 h-4" />
                <span>Add Subject</span>
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {(['general', 'naturalScience', 'socialScience'] as PresetKey[]).map((key) => {
            const p = ETHIOPIAN_SUBJECT_PRESETS[key];
            return (
              <div
                key={key}
                className="p-4 rounded-xl border flex flex-col justify-between gap-3"
                style={{backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)'}}
              >
                <div>
                  <div className="font-bold text-sm">{p.label}</div>
                  <div className="text-xs mt-1" style={{color: 'var(--text-muted)'}}>
                    {p.items.length} subjects: {p.items.slice(0, 4).map((i) => i.name).join(', ')}...
                  </div>
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => applySubjectPreset(key)}
                    className="bb-btn-secondary text-xs inline-flex items-center justify-center gap-1.5"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Apply Preset</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Active Subjects List */}
      <section className="bb-card rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b space-y-2.5" style={{borderColor: 'var(--border-subtle)'}}>
          <h3 className="text-sm font-bold">
            Shared Subjects Registry ({visibleSubjects.length})
          </h3>
          <SearchBox
            stableKey="subjects-search-input"
            value={subjectQuery}
            onChange={setSubjectQuery}
            placeholder="Search subject name, code, ID, or stream..."
            ariaLabel="Search subjects"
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
          <table className="w-full text-left text-sm min-w-[680px]">
            <thead>
              <tr className="border-b text-xs" style={{borderColor: 'var(--border-subtle)', color: 'var(--text-muted)'}}>
                <th className="py-2.5 px-4 font-medium">ID / Code</th>
                <th className="py-2.5 px-3 font-medium">Subject Name</th>
                <th className="py-2.5 px-3 font-medium">Grades / Stream</th>
                <th className="py-2.5 px-3 font-medium text-right">Weekly Periods</th>
                <th className="py-2.5 px-3 font-medium text-right">Pass %</th>
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{borderColor: 'var(--border-subtle)'}}>
              {visibleSubjects.map((s) => (
                <tr key={s.id} className={s.status === 'archived' ? 'opacity-60' : ''}>
                  <td className="py-2.5 px-4 tabular-data text-xs font-semibold">
                    {s.id}
                  </td>
                  <td className="py-2.5 px-3 font-semibold">
                    <HighlightText text={s.name} query={subjectQuery} />{' '}
                    {s.status === 'archived' && (
                      <span className="text-[11px]" style={{color: 'var(--text-muted)'}}>(Archived)</span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-xs" style={{color: 'var(--text-secondary)'}}>
                    G{s.grades.join(',')} · {s.stream}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-data">{s.weeklyPeriods}</td>
                  <td className="py-2.5 px-3 text-right tabular-data">{s.passThreshold ?? 50}%</td>
                  <td className="py-2.5 px-4 text-right">
                    {isAdmin && (
                      <div className="inline-flex gap-1">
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
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Inline Section × Teacher Assignment Matrix */}
      <TreeDisclosure
        id="subjects-matrix"
        title="Section × Teacher Assignment Matrix"
        subtitle="Assign teachers to every applicable section-subject inline"
        isOpen={Boolean(openDisclosures['subjects-matrix'])}
        onToggle={() => toggleDisclosure('subjects-matrix')}
        className="bb-card"
      >
        <div className="p-3 space-y-4">
          {snapshot.classFolders.map((folder) => {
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
  onClose: () => void;
  onSave: (sub: Omit<Subject, 'updatedAt'> & {id?: string}) => void;
}> = ({initial, onClose, onSave}) => {
  const [name, setName] = useState(initial?.name || '');
  const [code, setCode] = useState(initial?.code || '');
  const [weeklyPeriods, setWeeklyPeriods] = useState(initial?.weeklyPeriods || 4);
  const [passThreshold, setPassThreshold] = useState(initial?.passThreshold ?? 50);
  const [stream, setStream] = useState<Subject['stream']>(initial?.stream || 'All');
  const [grades, setGrades] = useState<number[]>(initial?.grades || [9, 10, 11, 12]);

  const toggleGrade = (g: number) =>
    setGrades((prev) => (prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g].sort()));

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave({
            id: initial?.id || code.toUpperCase(),
            code: code.toUpperCase(),
            name: name.trim(),
            weeklyPeriods,
            passThreshold,
            stream,
            grades: grades.length ? grades : [9, 10],
            status: initial?.status || 'active',
          });
        }}
        className="bb-card w-full max-w-md rounded-2xl p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-base">
            {initial ? `Edit Subject (${initial.id})` : 'Add Subject'}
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
              <label className="block text-xs font-medium mb-1">Stream</label>
              <select className="bb-input w-full" value={stream} onChange={(e) => setStream(e.target.value as Subject['stream'])}>
                <option value="All">All</option>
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
